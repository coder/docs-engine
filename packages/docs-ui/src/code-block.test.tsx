import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { CodeBlock as FumadocsCodeBlock, Pre } from "fumadocs-ui/components/codeblock";
import { type ReactNode, act } from "react";
import { createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { CodeBlock, copyCodeBlock } from "./code-block.js";

// The message Chrome gave in production for a code block copy from an unfocused tab.
const NOT_FOCUSED = "Failed to execute 'writeText' on 'Clipboard': Document is not focused.";

function stubWriteText(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

// Lets pending promises settle, and an unhandled rejection surface inside the test, which then fails.
const flush = () => act(async () => new Promise((resolve) => setImmediate(resolve)));

async function mount(t: TestContext, node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(node));
  const button = container.querySelector("button");
  assert.ok(button, "the copy button renders");
  const click = async () => {
    await act(async () => {
      button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await flush();
  };
  return { button, click };
}

for (const title of [undefined, "coder.yaml"]) {
  test(`the block renders as fumadocs' own, copy button included (title: ${title})`, () => {
    const block = (Block: typeof CodeBlock) =>
      renderToFragment(
        <Block title={title}>
          <Pre>
            <code>coder login</code>
          </Pre>
        </Block>,
      ).querySelector("figure")?.outerHTML;
    assert.equal(block(CodeBlock), block(FumadocsCodeBlock));
  });
}

for (const allowCopy of [false, "false"] as const) {
  test(`allowCopy ${JSON.stringify(allowCopy)} renders no copy button`, () => {
    const root = renderToFragment(
      <CodeBlock allowCopy={allowCopy}>
        <Pre>
          <code>coder login</code>
        </Pre>
      </CodeBlock>,
    );
    assert.equal(root.querySelectorAll("button").length, 0);
  });
}

test("a copy puts the block's code on the clipboard and shows the check", async (t) => {
  const copied: string[] = [];
  stubWriteText(async (text) => void copied.push(text));
  const { button, click } = await mount(
    t,
    <CodeBlock>
      <Pre>
        <code>
          <span>coder login</span>
          <span className="nd-copy-ignore">#</span>
          <span>coder list</span>
        </code>
      </Pre>
    </CodeBlock>,
  );
  await click();
  assert.equal(copied.length, 1);
  assert.equal(copied[0], "coder login\ncoder list");
  assert.equal(button.getAttribute("data-checked"), "true");
  assert.equal(button.querySelector(".sr-only")?.textContent, "Copied Text");
});

test("a refused write leaves no unhandled rejection and shows no check", async (t) => {
  stubWriteText(async () => {
    throw new DOMException(NOT_FOCUSED, "NotAllowedError");
  });
  const { button, click } = await mount(
    t,
    <CodeBlock title="install.sh">
      <Pre>
        <code>curl -fsSL https://code-server.dev/install.sh | sh</code>
      </Pre>
    </CodeBlock>,
  );
  await click();
  assert.equal(button.getAttribute("data-checked"), null);
  assert.equal(button.querySelector(".sr-only")?.textContent, "Copy Text");
});

test("copyCodeBlock rejects with an unexpected clipboard error", async () => {
  stubWriteText(async () => {
    throw new TypeError("clipboard exploded");
  });
  const button = renderToFragment(
    <CodeBlock>
      <Pre>
        <code>coder login</code>
      </Pre>
    </CodeBlock>,
  ).querySelector("button");
  assert.ok(button);
  await assert.rejects(copyCodeBlock(button), { name: "TypeError", message: "clipboard exploded" });
});

test("copyCodeBlock resolves false for a button outside a code block", async () => {
  stubWriteText(async () => {});
  assert.equal(await copyCodeBlock(document.createElement("button")), false);
});

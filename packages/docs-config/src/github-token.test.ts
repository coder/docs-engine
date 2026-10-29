import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import {
  createGitHubTokenResolver,
  type GitHubTokenEnv,
  githubAppJwt,
  pkcs8FromPem,
} from "./github-token.js";

const pkcs1 = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});
const pkcs8 = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const NOW = Date.parse("2026-10-29T12:00:00Z");
const HOUR = 60 * 60 * 1000;

const decode = (part: string): unknown =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** The JWT's claims, after checking its RS256 signature against `publicKey`. */
function verifiedClaims(jwt: string, publicKey: string): unknown {
  const [header, payload, signature] = jwt.split(".");
  assert.ok(header && payload && signature, "three JWT segments");
  assert.deepEqual(decode(header), { alg: "RS256", typ: "JWT" });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature, "base64url"),
    ),
    "signature verifies with the app's public key",
  );
  return decode(payload);
}

interface Call {
  method: string;
  url: string;
  authorization: string | null;
}

interface StubOptions {
  installationId?: number;
  mintStatus?: number;
  mintBody?: unknown;
}

/** A GitHub that answers the installation lookup and the token mint. */
function stubGitHub(stub: StubOptions = {}) {
  const calls: Call[] = [];
  let mints = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ method: init?.method ?? "GET", url, authorization: headers.get("authorization") });
    if (url === "https://api.github.com/orgs/coder/installation") {
      return Response.json({ id: stub.installationId ?? 42 });
    }
    if (/^https:\/\/api\.github\.com\/app\/installations\/[0-9]+\/access_tokens$/.test(url)) {
      mints += 1;
      if (stub.mintStatus) return new Response("{}", { status: stub.mintStatus });
      return Response.json(
        stub.mintBody ?? {
          token: `ghs_minted${mints}`,
          expires_at: new Date(NOW + HOUR).toISOString(),
        },
        { status: 201 },
      );
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

const appEnv = (extra: GitHubTokenEnv = {}): GitHubTokenEnv => ({
  DOCS_GITHUB_APP_ID: "123456",
  DOCS_GITHUB_APP_PRIVATE_KEY: pkcs1.privateKey,
  ...extra,
});

test("githubAppJwt signs with the PKCS#1 key GitHub issues, verifiable with its public key", async () => {
  const jwt = await githubAppJwt({ appId: "123456", privateKey: pkcs1.privateKey, now: NOW });
  const iat = NOW / 1000 - 60;
  assert.deepEqual(verifiedClaims(jwt, pkcs1.publicKey), { iat, exp: iat + 600, iss: "123456" });
});

test("githubAppJwt signs with a PKCS#8 key and with one stored with escaped newlines", async () => {
  const jwt = await githubAppJwt({ appId: "Iv1.abc", privateKey: pkcs8.privateKey, now: NOW });
  assert.deepEqual(verifiedClaims(jwt, pkcs8.publicKey), {
    iat: NOW / 1000 - 60,
    exp: NOW / 1000 + 540,
    iss: "Iv1.abc",
  });
  const escaped = pkcs1.privateKey.trim().replace(/\n/g, "\\n");
  const fromEscaped = await githubAppJwt({ appId: "1", privateKey: escaped, now: NOW });
  verifiedClaims(fromEscaped, pkcs1.publicKey);
});

test("pkcs8FromPem refuses anything but a PEM RSA private key", () => {
  assert.throws(() => pkcs8FromPem("not a key"), /not a PEM RSA private key/);
  assert.throws(() => pkcs8FromPem(pkcs1.publicKey), /not a PEM RSA private key/);
  const mismatched = pkcs1.privateKey.replace("END RSA PRIVATE KEY", "END PRIVATE KEY");
  assert.throws(() => pkcs8FromPem(mismatched), /not a PEM RSA private key/);
});

test("without an app, the resolver returns DOCS_GITHUB_TOKEN or nothing, and calls nothing", async () => {
  const { calls, fetchImpl } = stubGitHub();
  const log: string[] = [];
  const resolve = createGitHubTokenResolver({
    env: { DOCS_GITHUB_TOKEN: "ghp_x" },
    fetchImpl,
    log: (m) => log.push(m),
  });
  assert.deepEqual(await resolve(), { token: "ghp_x", credential: "token" });
  const anonymous = createGitHubTokenResolver({
    env: { DOCS_GITHUB_TOKEN: "", DOCS_GITHUB_APP_ID: "" },
    fetchImpl,
    log: (m) => log.push(m),
  });
  assert.deepEqual(await anonymous(), { token: undefined, credential: "anonymous" });
  assert.deepEqual(calls, []);
  assert.deepEqual(log, []);
});

test("with an app, the resolver mints for the coder installation with a JWT the key signed", async () => {
  const { calls, fetchImpl } = stubGitHub({ installationId: 77 });
  const log: string[] = [];
  const resolve = createGitHubTokenResolver({
    env: appEnv({ DOCS_GITHUB_TOKEN: "ghp_x" }),
    fetchImpl,
    now: () => NOW,
    log: (m) => log.push(m),
  });
  assert.deepEqual(await resolve(), { token: "ghs_minted1", credential: "app" });
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      "GET https://api.github.com/orgs/coder/installation",
      "POST https://api.github.com/app/installations/77/access_tokens",
    ],
  );
  for (const call of calls) {
    const jwt = call.authorization?.replace(/^Bearer /, "") ?? "";
    assert.equal((verifiedClaims(jwt, pkcs1.publicKey) as { iss: string }).iss, "123456");
  }
  assert.equal(log.length, 1);
  assert.match(log[0] ?? "", /app 123456 \(installation 77\)/);
  assert.doesNotMatch(log[0] ?? "", /ghs_minted1/);
});

test("DOCS_GITHUB_APP_INSTALLATION_ID skips the installation lookup", async () => {
  const { calls, fetchImpl } = stubGitHub();
  const resolve = createGitHubTokenResolver({
    env: appEnv({ DOCS_GITHUB_APP_INSTALLATION_ID: "9001" }),
    fetchImpl,
    now: () => NOW,
    log: () => {},
  });
  assert.equal((await resolve()).token, "ghs_minted1");
  assert.deepEqual(
    calls.map((c) => c.url),
    ["https://api.github.com/app/installations/9001/access_tokens"],
  );
});

test("the installation token is reused until five minutes before it expires", async () => {
  const { calls, fetchImpl } = stubGitHub();
  let now = NOW;
  const resolve = createGitHubTokenResolver({
    env: appEnv(),
    fetchImpl,
    now: () => now,
    log: () => {},
  });
  assert.equal((await resolve()).token, "ghs_minted1");
  now = NOW + HOUR - 5 * 60 * 1000 - 1;
  assert.equal((await resolve()).token, "ghs_minted1");
  now = NOW + HOUR - 5 * 60 * 1000;
  assert.equal((await resolve()).token, "ghs_minted2");
  // The installation is looked up once; only the token is minted again.
  assert.equal(calls.filter((c) => c.method === "GET").length, 1);
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
});

test("concurrent callers share one mint", async () => {
  const { calls, fetchImpl } = stubGitHub();
  const resolve = createGitHubTokenResolver({
    env: appEnv({ DOCS_GITHUB_APP_INSTALLATION_ID: "5" }),
    fetchImpl,
    now: () => NOW,
    log: () => {},
  });
  const tokens = await Promise.all([resolve(), resolve(), resolve()]);
  assert.deepEqual(
    tokens.map((t) => t.token),
    ["ghs_minted1", "ghs_minted1", "ghs_minted1"],
  );
  assert.equal(calls.length, 1);
});

test("a failed mint falls back to DOCS_GITHUB_TOKEN, then to anonymous, without throwing", async () => {
  const { fetchImpl } = stubGitHub({ mintStatus: 401 });
  const log: string[] = [];
  const withToken = createGitHubTokenResolver({
    env: appEnv({ DOCS_GITHUB_TOKEN: "ghp_x" }),
    fetchImpl,
    now: () => NOW,
    log: (m) => log.push(m),
  });
  assert.deepEqual(await withToken(), { token: "ghp_x", credential: "token" });
  assert.match(log[0] ?? "", /answered 401\); using DOCS_GITHUB_TOKEN$/);
  const anonymous = createGitHubTokenResolver({
    env: appEnv(),
    fetchImpl,
    now: () => NOW,
    log: (m) => log.push(m),
  });
  assert.deepEqual(await anonymous(), { token: undefined, credential: "anonymous" });
  assert.match(log[1] ?? "", /using anonymous requests$/);
});

test("every broken app configuration falls back and says why, never with the key", async () => {
  const keyLine = pkcs1.privateKey.split("\n")[1] ?? "";
  const network: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const cases: [string, GitHubTokenEnv, typeof fetch, RegExp][] = [
    ["no key", { DOCS_GITHUB_APP_ID: "1" }, stubGitHub().fetchImpl, /PRIVATE_KEY is not/],
    [
      "bad key",
      appEnv({ DOCS_GITHUB_APP_PRIVATE_KEY: "garbage" }),
      stubGitHub().fetchImpl,
      /not a PEM/,
    ],
    [
      "bad installation",
      appEnv({ DOCS_GITHUB_APP_INSTALLATION_ID: "abc" }),
      stubGitHub().fetchImpl,
      /INSTALLATION_ID is not a number/,
    ],
    [
      "no installation",
      appEnv(),
      stubGitHub({ installationId: Number.NaN }).fetchImpl,
      /answered|installation/,
    ],
    ["network", appEnv(), network, /fetch failed/],
    ["no token", appEnv(), stubGitHub({ mintBody: { token: "" } }).fetchImpl, /no token or expiry/],
  ];
  for (const [name, env, fetchImpl, reason] of cases) {
    const log: string[] = [];
    const resolve = createGitHubTokenResolver({
      env: { ...env, DOCS_GITHUB_TOKEN: "ghp_x" },
      fetchImpl,
      now: () => NOW,
      log: (m) => log.push(m),
    });
    assert.deepEqual(await resolve(), { token: "ghp_x", credential: "token" }, name);
    assert.equal(log.length, 1, name);
    assert.match(log[0] ?? "", reason, name);
    assert.ok(!(log[0] ?? "").includes(keyLine), `${name}: no key material in the log`);
  }
});

test("a failed mint is tried again on the next call", async () => {
  let failing = true;
  const { fetchImpl: working } = stubGitHub();
  const fetchImpl: typeof fetch = async (input, init) =>
    failing ? new Response("{}", { status: 502 }) : working(input, init);
  const resolve = createGitHubTokenResolver({
    env: appEnv(),
    fetchImpl,
    now: () => NOW,
    log: () => {},
  });
  assert.equal((await resolve()).credential, "anonymous");
  failing = false;
  assert.deepEqual(await resolve(), { token: "ghs_minted1", credential: "app" });
});

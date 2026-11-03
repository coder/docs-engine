/** Which credential a GitHub request carries, for logs; never the token itself. */
export type GitHubCredential = "app" | "token" | "anonymous";

export interface GitHubToken {
  token: string | undefined;
  credential: GitHubCredential;
}

export type GitHubTokenEnv = Readonly<Record<string, string | undefined>>;

export interface GitHubTokenResolverOptions {
  /** Read on every call; defaults to `process.env`. */
  env?: GitHubTokenEnv;
  fetchImpl?: typeof fetch;
  /** Milliseconds since the epoch. */
  now?: () => number;
  /** Per-request timeout. */
  timeoutMs?: number;
  /** Told when an app token is minted or could not be; never given a key or a token. */
  log?: (message: string) => void;
}

/** The organization whose installation a token is minted for when no installation ID is set. */
export const GITHUB_APP_OWNER = "coder";

const GITHUB_API = "https://api.github.com";
// Mint again this long before GitHub's one-hour expiry.
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const base64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const derLength = (length: number): number[] => {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return [0x80 | bytes.length, ...bytes];
};

const der = (tag: number, ...parts: ArrayLike<number>[]): Uint8Array<ArrayBuffer> => {
  const content = parts.flatMap((part) => Array.from(part));
  return new Uint8Array([tag, ...derLength(content.length), ...content]);
};

// version 0, then the rsaEncryption AlgorithmIdentifier with NULL parameters.
const PKCS8_RSA_PREFIX = [
  0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
];

/**
 * The PKCS#8 DER of a PEM private key. GitHub hands out PKCS#1
 * (`BEGIN RSA PRIVATE KEY`), which WebCrypto cannot import, so that is
 * wrapped; PKCS#8 (`BEGIN PRIVATE KEY`) passes through. Escaped `\n`, as
 * some secret stores keep a multi-line value, is accepted.
 */
export function pkcs8FromPem(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replace(/\\n/g, "\n");
  const match =
    /-----BEGIN (RSA )?PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END (RSA )?PRIVATE KEY-----/.exec(
      text,
    );
  if (!match || match[1] !== match[3]) {
    throw new Error("the GitHub App private key is not a PEM RSA private key");
  }
  const binary = atob((match[2] ?? "").replace(/\s+/g, ""));
  const body = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) body[i] = binary.charCodeAt(i);
  return match[1] ? der(0x30, PKCS8_RSA_PREFIX, der(0x04, body)) : body;
}

export interface GitHubAppJwtInput {
  /** The App ID or Client ID, GitHub's `iss`. */
  appId: string;
  /** PEM, PKCS#1 or PKCS#8. */
  privateKey: string;
  /** Milliseconds since the epoch. */
  now: number;
}

/**
 * An RS256 JWT that authenticates as the app, signed with WebCrypto so it
 * runs on Node and on edge runtimes alike. Backdated a minute for clock
 * drift and valid for nine more, inside GitHub's ten-minute limit.
 */
export async function githubAppJwt(input: GitHubAppJwtInput): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8FromPem(input.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const iat = Math.floor(input.now / 1000) - 60;
  const encode = (value: object) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const signingInput = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat, exp: iat + 600, iss: input.appId })}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64url(new Uint8Array(signature))}`;
}

interface AppConfig {
  appId: string;
  privateKey: string;
  installationId: string | undefined;
}

/**
 * A function that returns the GitHub token to send: an installation token of
 * the GitHub App named by `DOCS_GITHUB_APP_ID` and
 * `DOCS_GITHUB_APP_PRIVATE_KEY` (for `DOCS_GITHUB_APP_INSTALLATION_ID`, or
 * else the app's installation on the `coder` organization), else
 * `DOCS_GITHUB_TOKEN`, else none. The installation token is kept until
 * shortly before it expires. Any failure to mint falls back, so it never
 * throws.
 */
export function createGitHubTokenResolver(
  options: GitHubTokenResolverOptions = {},
): () => Promise<GitHubToken> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const log = options.log ?? ((message: string) => console.warn(message));
  let cached: { app: string; token: string; expiresAt: number } | undefined;
  let installation: { appId: string; id: string } | undefined;
  let pending: { app: string; token: Promise<string> } | undefined;

  const call = async (url: string, method: string, jwt: string): Promise<unknown> => {
    const response = await fetchImpl(url, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${jwt}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "coder-docs-engine",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`${method} ${url} answered ${response.status}`);
    return response.json();
  };

  const mint = async (app: AppConfig, cacheKey: string): Promise<string> => {
    const jwt = await githubAppJwt({ appId: app.appId, privateKey: app.privateKey, now: now() });
    let id = app.installationId;
    if (id === undefined && installation?.appId === app.appId) id = installation.id;
    if (id === undefined) {
      const found = (await call(
        `${GITHUB_API}/orgs/${GITHUB_APP_OWNER}/installation`,
        "GET",
        jwt,
      )) as { id?: unknown };
      if (typeof found.id !== "number") {
        throw new Error(`the app has no installation on ${GITHUB_APP_OWNER}`);
      }
      id = String(found.id);
      installation = { appId: app.appId, id };
    }
    const minted = (await call(
      `${GITHUB_API}/app/installations/${id}/access_tokens`,
      "POST",
      jwt,
    )) as { token?: unknown; expires_at?: unknown };
    const expiresAt = typeof minted.expires_at === "string" ? Date.parse(minted.expires_at) : NaN;
    if (typeof minted.token !== "string" || minted.token === "" || Number.isNaN(expiresAt)) {
      throw new Error("the installation token answer has no token or expiry");
    }
    cached = { app: cacheKey, token: minted.token, expiresAt };
    log(
      `GitHub requests use an installation token of app ${app.appId} (installation ${id}), valid until ${new Date(expiresAt).toISOString()}`,
    );
    return minted.token;
  };

  return async () => {
    const env = options.env ?? globalThis.process?.env ?? {};
    const fallbackToken = env.DOCS_GITHUB_TOKEN || undefined;
    const fallback: GitHubToken = fallbackToken
      ? { token: fallbackToken, credential: "token" }
      : { token: undefined, credential: "anonymous" };
    const appId = env.DOCS_GITHUB_APP_ID?.trim();
    if (!appId) return fallback;
    const fallingBack = `using ${fallback.credential === "token" ? "DOCS_GITHUB_TOKEN" : "anonymous requests"}`;
    const privateKey = env.DOCS_GITHUB_APP_PRIVATE_KEY;
    if (!privateKey) {
      log(`DOCS_GITHUB_APP_ID is set but DOCS_GITHUB_APP_PRIVATE_KEY is not; ${fallingBack}`);
      return fallback;
    }
    const installationId = env.DOCS_GITHUB_APP_INSTALLATION_ID?.trim() || undefined;
    if (installationId !== undefined && !/^[0-9]+$/.test(installationId)) {
      log(`DOCS_GITHUB_APP_INSTALLATION_ID is not a number; ${fallingBack}`);
      return fallback;
    }
    const cacheKey = `${appId}/${installationId ?? ""}`;
    if (cached?.app === cacheKey && now() < cached.expiresAt - REFRESH_MARGIN_MS) {
      return { token: cached.token, credential: "app" };
    }
    try {
      if (pending?.app !== cacheKey) {
        const token: Promise<string> = mint(
          { appId, privateKey, installationId },
          cacheKey,
        ).finally(() => {
          if (pending?.token === token) pending = undefined;
        });
        pending = { app: cacheKey, token };
      }
      return { token: await pending.token, credential: "app" };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log(`GitHub App token unavailable (${reason}); ${fallingBack}`);
      return fallback;
    }
  };
}

/** One resolution, for a script that makes its GitHub requests once. */
export function resolveGitHubToken(options: GitHubTokenResolverOptions = {}): Promise<GitHubToken> {
  return createGitHubTokenResolver(options)();
}

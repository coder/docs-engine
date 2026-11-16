// Every secret lives in an environment with a branch, tag or reviewer rule, so
// a job that reads one must name that environment: a job without one can only
// be reading a repository secret, which any branch's workflow can read too.

const KEY_ONLY = /^(["']?)([A-Za-z0-9_-]+)\1:\s*(?:#.*)?$/;
const SECRET_READ = /(?<![\w.-])secrets\b(?:\.([A-Za-z0-9_]+)|\[\s*(['"])([A-Za-z0-9_]+)\2\s*\])?/g;
const INHERIT = /^secrets:\s*inherit\s*(?:#.*)?$/;
// Read by a caller in another repository; inside this one it falls back to the job token.
const READ_TOKEN_FALLBACK = /secrets\.DOCS_ENGINE_READ_TOKEN\s*\|\|\s*github\.token/g;
const UNPARSED = "<unparsed>";

const indentOf = (line) => line.length - line.trimStart().length;
const unquote = (value) => value.replace(/^(["'])(.*)\1$/, "$2");

function secretsReadOn(trimmed) {
  const names = new Set();
  const value = trimmed.replace(READ_TOKEN_FALLBACK, "").replace(/^(?:- )?secrets:/, "");
  for (const match of value.matchAll(SECRET_READ)) {
    const name = match[1] ?? match[3] ?? "*";
    if (name !== "GITHUB_TOKEN") names.add(name);
  }
  return names;
}

/**
 * The jobs in a workflow's text that read a secret other than `GITHUB_TOKEN`
 * without declaring an `environment:`, each with the secrets it reads, sorted
 * (`*` for a read whose name can't be told). A read the scanner can't place in
 * a job is reported under `<unparsed>`. Each of `guards` (`{ job, step }`) names
 * a step that fails when its secrets are visible, so its reads are not counted.
 */
export function jobsReadingSecretsWithoutEnvironment(text, { guards = [] } = {}) {
  const flagged = [];
  const unparsed = new Set();
  let inJobs = false;
  let jobIndent = null;
  let propIndent = null;
  let job = null;
  const finish = () => {
    if (!job) return;
    if (job.inherits && !job.uses.startsWith("./")) job.secrets.add("*");
    if (!job.environment && job.secrets.size > 0) {
      flagged.push({ job: job.name, secrets: [...job.secrets].sort() });
    }
    job = null;
  };
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || (trimmed.startsWith("#") && !trimmed.includes("${{"))) continue;
    const indent = indentOf(line);
    if (indent === 0) {
      finish();
      inJobs = /^jobs:\s*(?:#.*)?$/.test(line);
      jobIndent = null;
    } else if (inJobs) {
      jobIndent ??= indent;
      if (indent <= jobIndent) {
        finish();
        const header = indent === jobIndent && KEY_ONLY.exec(trimmed);
        if (header) {
          job = {
            name: header[2],
            environment: false,
            uses: "",
            inherits: false,
            step: null,
            secrets: new Set(),
          };
          propIndent = null;
          continue;
        }
      } else if (job) {
        propIndent ??= indent;
        if (indent === propIndent) {
          if (trimmed.startsWith("environment:")) job.environment = true;
          const uses = /^uses:\s*(\S+)/.exec(trimmed);
          if (uses) job.uses = unquote(uses[1]);
        } else {
          if (trimmed.startsWith("- ")) job.step = null;
          const name = /^(?:- )?name:\s*(.*?)\s*$/.exec(trimmed);
          if (name) job.step = unquote(name[1]);
        }
      }
    }
    if (job && guards.some((guard) => guard.job === job.name && guard.step === job.step)) continue;
    const target = job ? job.secrets : unparsed;
    if (INHERIT.test(trimmed)) {
      if (job) job.inherits = true;
      else unparsed.add("*");
      continue;
    }
    for (const name of secretsReadOn(trimmed)) target.add(name);
  }
  finish();
  if (unparsed.size > 0) flagged.push({ job: UNPARSED, secrets: [...unparsed].sort() });
  return flagged;
}

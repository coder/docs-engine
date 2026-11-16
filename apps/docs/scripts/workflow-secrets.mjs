// Every secret lives in an environment with a branch, tag or reviewer rule, so
// a job that reads one must name that environment: a job without one can only
// be reading a repository secret, which any branch's workflow can read too.

const JOB = /^ {2}([A-Za-z0-9_-]+):\s*$/;
const STEP = /^ {6}- /;
const STEP_NAME = /^ {6}(?:- | {2})name:\s*(.*)$/;
const ENVIRONMENT = /^ {4}environment:/;
const SECRET = /secrets\.([A-Za-z0-9_]+)/g;
// A step that fails when the named secret is visible proves its absence; it never uses it.
const GUARD = /^Refuse to run holding\b/;
// Read by a caller in another repository; inside this one it falls back to the job token.
const READ_TOKEN_FALLBACK = /secrets\.DOCS_ENGINE_READ_TOKEN\s*\|\|\s*github\.token/g;

/**
 * The jobs in a workflow's text that read a secret other than `GITHUB_TOKEN`
 * without declaring an `environment:`, each with the secrets it reads, sorted.
 */
export function jobsReadingSecretsWithoutEnvironment(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (start === -1) return [];
  const flagged = [];
  let job = null;
  const finish = () => {
    if (job && !job.environment && job.secrets.size > 0) {
      flagged.push({ job: job.name, secrets: [...job.secrets].sort() });
    }
  };
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const header = JOB.exec(line);
    if (header) {
      finish();
      job = { name: header[1], environment: false, secrets: new Set(), guard: false };
      continue;
    }
    if (!job) continue;
    if (ENVIRONMENT.test(line)) job.environment = true;
    if (STEP.test(line)) job.guard = false;
    const name = STEP_NAME.exec(line);
    if (name) job.guard = GUARD.test(name[1].trim());
    if (job.guard) continue;
    for (const match of line.replace(READ_TOKEN_FALLBACK, "").matchAll(SECRET)) {
      if (match[1] !== "GITHUB_TOKEN") job.secrets.add(match[1]);
    }
  }
  finish();
  return flagged;
}

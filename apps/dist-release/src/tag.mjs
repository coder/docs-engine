const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseReleaseTag(tag) {
  const match = TAG.exec(tag);
  if (!match)
    throw new Error(`not a release tag (want vMAJOR.MINOR.PATCH): ${JSON.stringify(tag)}`);
  return `${match[1]}.${match[2]}.${match[3]}`;
}

import path from 'node:path';

/**
 * Numbers a filename that is already taken, the way a file system would ("Remiss.pdf" becomes
 * "Remiss (2).pdf"), so two files never share a name among the attachments of an errand.
 */
export const unusedFilename = (filename: string, taken: string[]): string => {
  const used = new Set(taken.map(name => name.toLowerCase()));
  const isFree = (candidate: string) => !used.has(candidate.toLowerCase());
  if (isFree(filename)) return filename;

  const { name, ext } = path.parse(filename);
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})${ext}`;
    if (isFree(candidate)) return candidate;
  }
};

const nums = (s: string) => (s.match(/\d+/g) || []).map((n) => parseInt(n, 10));

// volume keys can be nested paths (folder/file.pdf): order and label by the file name, path only breaks ties
const base = (f: string) => f.split('/').pop() ?? f;
export function compareVolumes(a: string, b: string) {
  const x = nums(base(a)), y = nums(base(b));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return a.localeCompare(b);
}
export const sortVolumes = (v: string[]) => [...v].sort(compareVolumes);
export const volLabel = (f: string) => base(f).replace(/\.pdf$/i, '');
export const readerHref = (title: string, vol: string) =>
  `/read?title=${encodeURIComponent(title)}&vol=${encodeURIComponent(vol)}`;

export const downloadHref = (title: string, vol: string) =>
  `/pdf?title=${encodeURIComponent(title)}&vol=${encodeURIComponent(vol)}&download=1`;

// Reads a .tar.gz (GitHub's repo tarball) into a Map of path -> bytes. Enough of ustar + pax
// for GitHub's archives: regular files, long names via pax "path=", global headers skipped.
export async function untarGz(body) {
  const stream = body.pipeThrough(new DecompressionStream('gzip'));
  return untar(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export function untar(buf) {
  const td = new TextDecoder();
  const field = (o, n) => {
    const s = td.decode(buf.subarray(o, o + n));
    const z = s.indexOf('\0');
    return z >= 0 ? s.slice(0, z) : s;
  };
  const files = new Map();
  let off = 0;
  let paxPath = null;
  while (off + 512 <= buf.length) {
    const name = field(off, 100);
    if (!name) break;
    const size = parseInt(field(off + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(buf[off + 156] || 48);
    const prefix = field(off + 345, 155);
    const body = buf.subarray(off + 512, off + 512 + size);
    if (type === 'x') {
      const m = td.decode(body).match(/\d+ path=([^\n]*)\n/);
      paxPath = m ? m[1] : null;
    } else {
      if (type === '0') files.set(paxPath || (prefix ? `${prefix}/${name}` : name), body);
      paxPath = null;
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

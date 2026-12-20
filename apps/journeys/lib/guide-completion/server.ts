import 'server-only';
import {parseCompletionSheet, parseCompletionWrite, type GuideCompletionSheet} from './contracts.ts';

const maxBodyBytes = 1024 * 1024;

function rejectDuplicateKeys(source: string) {
  const objects: Array<Set<string> | undefined> = [];
  for (const [token, quoted, colon] of source.matchAll(/[{}]|("(?:[^"\\]|\\.)*")(\s*:)?|"/g)) {
    if (token === '{') objects.push(undefined);
    else if (token === '}') objects.pop();
    else if (token === '"') throw Error('INVALID');
    else if (colon) {
      const key: string = JSON.parse(quoted);
      const keys = objects[objects.length - 1] ??= new Set<string>();
      if (keys.has(key)) throw Error('INVALID');
      keys.add(key);
    }
  }
}

export async function readCompletionWrite(request: Request) {
  if (Number(request.headers.get('content-length')) > maxBodyBytes || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(chunk.value);
    }
    const source = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks, size));
    rejectDuplicateKeys(source);
    return parseCompletionWrite(JSON.parse(source));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function readCompletionSheet(data: unknown, guideId: string): GuideCompletionSheet | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'guideId')) return null;
  const {guideId: returnedId, ...fields} = data as Record<string, unknown>;
  if (returnedId !== guideId) return null;
  const sheet = parseCompletionSheet(fields);
  if (sheet?.revision === 0 && (sheet.items.length || sheet.dismissedImportStops.length)) return null;
  return sheet;
}

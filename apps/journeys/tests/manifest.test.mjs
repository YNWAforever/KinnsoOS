import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import manifest from '../app/manifest.ts';

test('the install manifest describes the walk app with both icon sizes', () => {
  const value = manifest();
  assert.equal(value.name, 'Kinnso OS 路線');
  assert.equal(value.short_name, 'Kinnso 路線');
  assert.equal(value.start_url, '/zh-HK/walks');
  assert.equal(value.display, 'standalone');
  assert.equal(value.theme_color, '#151a17');
  const icons = value.icons ?? [];
  assert.deepEqual(icons.map(icon => [icon.sizes, icon.purpose ?? 'any']),
    [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
  assert.ok(icons.every(icon => icon.src?.startsWith('/icons/') && icon.type === 'image/png'));
});

test('every manifest icon exists and has the size it declares', () => {
  for (const icon of manifest().icons ?? []) {
    assert.ok(icon.src);
    const url = new URL(`../public${icon.src}`, import.meta.url);
    const bytes = readFileSync(url);
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${icon.src} must be a png`);
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(`${width}x${height}`, icon.sizes, `${icon.src} size`);
  }
});

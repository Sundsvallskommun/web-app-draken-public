import { apiService } from '@common/services/api-service';
import { beforeEach, expect, test, vi } from 'vitest';

import { getSupportMetadata } from './support-metadata-service';

vi.mock('@common/services/api-service', () => ({ apiService: { get: vi.fn() } }));

const MUNICIPALITY_ID = '2281';

beforeEach(() => {
  vi.mocked(apiService.get).mockReset();
});

test('the metadata is handed back with the categories in name order', async () => {
  vi.mocked(apiService.get).mockResolvedValueOnce({
    data: { namespace: 'AOT', categories: [{ displayName: 'Tobak' }, { displayName: 'Alkohol' }] },
  } as never);

  const { metadata, error } = await getSupportMetadata(MUNICIPALITY_ID);

  expect(error).toBeUndefined();
  expect(metadata?.namespace).toBe('AOT');
  expect(metadata?.categories?.map((category) => category.displayName)).toEqual(['Alkohol', 'Tobak']);
});

test('a failed read hands back no metadata, so a store that has it keeps it', async () => {
  vi.mocked(apiService.get).mockRejectedValueOnce({ response: { status: 503 } });

  expect(await getSupportMetadata(MUNICIPALITY_ID)).toEqual({ error: 503 });
});

test('a failure with no status of its own is still reported as an error', async () => {
  vi.mocked(apiService.get).mockRejectedValueOnce(new Error('Network down'));

  expect(await getSupportMetadata(MUNICIPALITY_ID)).toEqual({ error: 'UNKNOWN ERROR' });
});

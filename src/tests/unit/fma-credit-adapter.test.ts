import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseFmaCreditEntities } from '$lib/server/sources/fma-adapter';

const FIXTURE = fileURLToPath(
	new URL('../../../samples/fma_165_13-12-2026.csv', import.meta.url)
);
const MERGED_FIXTURE = fileURLToPath(
	new URL('../../../samples/fma_credit_merged_13-12-2026.csv', import.meta.url)
);

describe('parseFmaCreditEntities', () => {
	it('parses all 388 FMA credit rows and tags the category', async () => {
		const entities = await parseFmaCreditEntities({
			type: 'csv',
			text: readFileSync(FIXTURE, 'utf-8')
		});

		expect(entities).toHaveLength(388);
		expect(entities.every((entity) => entity.categorie === 'Banken - In Österreich lizenzierte Banken')).toBe(true);
		expect(entities[0]).toMatchObject({
			denomination: 'A.B.S. Factoring AG',
			ville: 'Puch bei Hallein',
			pays: 'Austria',
			source: 'fma'
		});
		expect(entities[0].extra).toMatchObject({
			bankleitzahl: '74500',
			firmenbuchnummer: '62648f'
		});
	});

	it('keeps the per-row category in a merged 165 + 354 export', async () => {
		const entities = await parseFmaCreditEntities({
			type: 'csv',
			text: readFileSync(MERGED_FIXTURE, 'utf-8')
		});

		expect(entities).toHaveLength(407);
		expect(
			entities.filter(
				(entity) => entity.categorie === 'Banken - In Österreich lizenzierte Banken'
			)
		).toHaveLength(388);
		expect(
			entities.filter(
				(entity) =>
					entity.categorie ===
					'Banken - EWR-Banken in Österreich (Niederlassungsfreiheit)'
			)
		).toHaveLength(19);
		expect(new Set(entities.map((entity) => entity.pays))).toEqual(new Set(['Austria']));
	});
});

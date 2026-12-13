import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseFmaPaymentEntities } from '$lib/server/sources/fma-adapter';

const MERGED_FIXTURE = fileURLToPath(
	new URL('../../../samples/fma_payment_merged_13-12-2026.csv', import.meta.url)
);

describe('parseFmaPaymentEntities', () => {
	it('merges 1977 payment institutions and 2193 e-money institutions', async () => {
		const entities = await parseFmaPaymentEntities({
			type: 'csv',
			text: readFileSync(MERGED_FIXTURE, 'utf-8')
		});

		expect(entities).toHaveLength(9);
		expect(
			entities.filter(
				(entity) =>
					entity.categorie ===
					'Zahlungsinstitute - In Österreich lizenzierte Zahlungsinstitute'
			)
		).toHaveLength(7);
		expect(
			entities.filter(
				(entity) =>
					entity.categorie ===
					'E-Geld-Institute - In Österreich lizenzierte E-Geld-Institute'
			)
		).toHaveLength(2);
		expect(entities[0]).toMatchObject({
			denomination: 'DaoPay GmbH',
			ville: 'Wien',
			pays: 'Österreich',
			source: 'fma'
		});
	});
});

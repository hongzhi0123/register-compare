import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseFmaHtml } from '$lib/server/sources/fma-adapter';

const FIXTURE = fileURLToPath(new URL('../../../samples/fma_udb_page.html', import.meta.url));

describe('parseFmaHtml', () => {
	const entities = parseFmaHtml(readFileSync(FIXTURE, 'utf-8'));

	it('parses every card on the page', () => {
		expect(entities).toHaveLength(100);
	});

	it('maps name, category and address', () => {
		expect(entities[0]).toMatchObject({
			denomination: 'AAB Analytische Anlageberatung GmbH',
			ville: 'Grünwald',
			pays: 'Deutschland',
			categorie: 'WPDL - Notifizierte EWR-Wertpapierfirmen'
		});
		expect(entities[0].extra).toMatchObject({
			strasse: 'Südliche Münchener Straße 2 a',
			plz: '82031'
		});
	});

	it('maps legal information and splits multiple categories', () => {
		const bank = entities.find((entity) => entity.denomination === 'A.B.S. Factoring AG');
		expect(bank).toBeDefined();
		expect(bank?.ville).toBe('Puch bei Hallein');
		expect(bank?.pays).toBe('Österreich');
		expect(bank?.categorie).toContain('Banken - In Österreich lizenzierte Banken');
		expect(bank?.categorie).toContain(
			'Banken - Österreichische Banken im EWR (Dienstleistungsfreiheit)'
		);
		expect(bank?.extra?.bankleitzahl).toBe('74500');
		expect(bank?.extra?.firmenbuchnummer).toBe('62648f');
	});

	it('keeps the FMA detail id for every entity', () => {
		const ids = entities.map((entity) => entity.extra?.fmaId).filter(Boolean);
		expect(ids).toHaveLength(entities.length);
		expect(new Set(ids).size).toBe(ids.length);
	});
});

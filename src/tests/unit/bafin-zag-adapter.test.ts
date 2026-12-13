import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	parseBafinZagDetail,
	parseBafinZagSearchPage
} from '$lib/server/sources/bafin-zag-adapter';

const SEARCH_FIXTURE = fileURLToPath(
	new URL('../../../samples/bafin_zag_page.html', import.meta.url)
);
const DETAIL_FIXTURE = fileURLToPath(
	new URL('../../../samples/bafin_zag_detail.html', import.meta.url)
);

describe('parseBafinZagSearchPage', () => {
	const page = parseBafinZagSearchPage(readFileSync(SEARCH_FIXTURE, 'utf-8'));

	it('parses the 20 companies and the pagination state', () => {
		expect(page.items).toHaveLength(20);
		expect(page.maxPage).toBe(7);
		expect(page.tablePrefix).toBe('d-4036871');
	});

	it('maps the first company id and name', () => {
		expect(page.items[0]).toEqual({
			id: '110140',
			name: 'AGw Allgemeine Geldwechsel Förster GmbH Wechselstube am Steindamm'
		});
	});
});

describe('parseBafinZagDetail', () => {
	const entity = parseBafinZagDetail(readFileSync(DETAIL_FIXTURE, 'utf-8'));

	it('maps the company, category and address', () => {
		expect(entity).toMatchObject({
			denomination: 'AGw Allgemeine Geldwechsel Förster GmbH Wechselstube am Steindamm',
			ville: 'Hamburg',
			pays: 'Deutschland',
			categorie: 'Zahlungsinstitut (ZAG)',
			idReferentiel: '110140',
			source: 'bafin'
		});
		expect(entity.extra).toMatchObject({
			bafinId: '110140',
			plz: '20099',
			strasse: 'Steindamm 1'
		});
	});

	it('parses both licences and their dates', () => {
		expect(entity.erlaubnisseDetails).toHaveLength(2);
		expect(entity.erlaubnisseDetails?.[0]).toMatchObject({
			text: 'Auszahlungsgeschäft (§ 1 Abs. 1 Satz 2 Nr. 2 ZAG)',
			startDate: '13.07.2018',
			endDate: null
		});
		expect(entity.erlaubnisseDetails?.[1]).toMatchObject({
			text: 'Einzahlungsgeschäft (§ 1 Abs. 1 Satz 2 Nr. 1 ZAG)',
			startDate: '30.07.2018',
			endDate: null
		});
	});

	it('derives the PSD2 payment role', () => {
		expect(entity.rolesSummary).toContain('PSP_PI');
	});
});

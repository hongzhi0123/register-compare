import type { CountryRoles, ErlaubnisDetail, NormalizedEntity } from '$lib/types';

export interface BafinZagSearchItem {
	id: string;
	name: string;
}

export interface BafinZagSearchPage {
	items: BafinZagSearchItem[];
	maxPage: number;
	tablePrefix: string | null;
}

const HTML_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	sect: '§',
	auml: 'ä',
	ouml: 'ö',
	uuml: 'ü',
	Auml: 'Ä',
	Ouml: 'Ö',
	Uuml: 'Ü',
	szlig: 'ß'
};

function decodeHtmlEntities(value: string): string {
	return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
		if (entity.startsWith('#')) {
			const hexadecimal = entity[1]?.toLowerCase() === 'x';
			const codePoint = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
			return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
		}
		return HTML_ENTITIES[entity] ?? HTML_ENTITIES[entity.toLowerCase()] ?? match;
	});
}

function cleanHtmlText(value: string): string {
	return decodeHtmlEntities(
		value
			.replace(/<br\s*\/?>/gi, ' ')
			.replace(/<[^>]*>/g, ' ')
	)
		.replace(/\u00a0/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export function parseBafinZagSearchPage(html: string): BafinZagSearchPage {
	const items: BafinZagSearchItem[] = [];
	const seen = new Set<string>();

	for (const match of html.matchAll(/<a href="zahlinst\.do\?id=(\d+)">([\s\S]*?)<\/a>/gi)) {
		const id = match[1];
		const name = cleanHtmlText(match[2]);
		if (!id || !name || seen.has(id)) continue;
		seen.add(id);
		items.push({ id, name });
	}

	const pageNumbers = [...html.matchAll(/d-\d+-p=(\d+)/g)]
		.map((match) => Number(match[1]))
		.filter((page) => Number.isFinite(page));
	const maxPage = pageNumbers.length > 0 ? Math.max(...pageNumbers) : 1;
	const tablePrefixMatch = html.match(/d-\d+-p=\d+/);
	const tablePrefix = tablePrefixMatch?.[0].replace(/-p=\d+$/, '') ?? null;

	return { items, maxPage, tablePrefix };
}

const LAND_TO_CODE: Record<string, string> = {
	Deutschland: 'DE',
	Österreich: 'AT',
	Frankreich: 'FR',
	Niederlande: 'NL',
	Irland: 'IE',
	Dänemark: 'DK',
	Luxemburg: 'LU',
	Finnland: 'FI',
	Liechtenstein: 'LI',
	Italien: 'IT',
	Spanien: 'ES',
	Belgien: 'BE',
	Schweden: 'SE',
	Norwegen: 'NO',
	Polen: 'PL',
	Tschechien: 'CZ',
	Portugal: 'PT',
	Griechenland: 'GR',
	Ungarn: 'HU'
};

function landToCountryCode(land: string): string {
	return LAND_TO_CODE[land] ?? land.slice(0, 2).toUpperCase();
}

function zagRoles(category: string, services: string[]): string[] {
	const all = [category, ...services].join(' ');
	const roles = new Set<string>();
	if (/E-Geld/i.test(all)) roles.add('PSP_EMI');
	if (/Kontoinformations/i.test(all)) roles.add('PSP_AI');
	if (
		/Zahlungsinstitut|Zweigstelle|Zahlungsdien|Auszahlungs|Einzahlungs|Finanztransfer|Kreditkarten|Geldkarten|Giro|Scheck/i.test(
			all
		)
	) {
		roles.add('PSP_PI');
	}
	return [...roles];
}

export function parseBafinZagDetail(html: string): NormalizedEntity {
	const content =
		html.match(/<div id="content">([\s\S]*?)<\/div>\s*<!-- #content -->/i)?.[1] ?? html;
	const category = cleanHtmlText(content.match(/<h2>([\s\S]*?)<\/h2>/i)?.[1] ?? '');
	const addressBlock =
		content.match(/<h2>[\s\S]*?<\/h2>\s*<p>([\s\S]*?)<\/p>/i)?.[1] ?? '';
	const lines = addressBlock
		.split(/<br\s*\/?>/i)
		.map((line) => cleanHtmlText(line))
		.filter(Boolean);

	const name = lines[0] ?? '(sans nom)';
	const strasse = lines[1] ?? null;
	const cityLine = lines[2] ?? '';
	const land = lines[3] ?? null;
	const cityMatch = cityLine.match(/^(\d{4,5})\s*(.*)$/);
	const plz = cityMatch?.[1] ?? null;
	const stadt = (cityMatch?.[2] || cityLine) || null;
	const id = content.match(/<p>\s*ID\s+(\d+)\s*<\/p>/i)?.[1] ?? '';

	const erlaubnisse: ErlaubnisDetail[] = [];
	const table = content.match(/<table[^>]*id="erlaubnis"[\s\S]*?<\/table>/i)?.[0] ?? '';
	for (const row of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
		const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) =>
			cleanHtmlText(cell[1])
		);
		if (cells.length < 2 || !cells[0]) continue;
		erlaubnisse.push({
			text: cells[0],
			startDate: cells[1] || null,
			endDate: cells[2] || null,
			endReason: null
		});
	}

	const roles = zagRoles(
		category,
		erlaubnisse.map((entry) => entry.text)
	);
	const rolesByCountry: CountryRoles[] = [];
	if (land && roles.length > 0) {
		rolesByCountry.push({
			countryCode: landToCountryCode(land),
			countryName: land,
			roles
		});
	}

	return {
		siren: '',
		denomination: name,
		ville: stadt,
		pays: land,
		categorie: category || null,
		lei: null,
		idReferentiel: id || undefined,
		source: 'bafin',
		rolesByCountry,
		rolesSummary: roles.join(', '),
		erlaubnisseDetails: erlaubnisse.length > 0 ? erlaubnisse : undefined,
		extra: {
			bafinId: id || null,
			plz,
			strasse,
			gattung: category || null,
			erlaubnisseRaw:
				erlaubnisse.length > 0 ? erlaubnisse.map((entry) => entry.text).join(' | ') : null
		}
	};
}

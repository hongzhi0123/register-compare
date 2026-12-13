import type { NormalizedEntity } from '$lib/types';
import { parseCsv } from './csv-parser';
import type { ParseInput } from './types';

export async function parseFmaEntities(input: ParseInput): Promise<NormalizedEntity[]> {
	if (!input.text) throw new Error('FMA parser requires CSV text');

	const rows = parseCsv(input.text, ';');
	if (rows.length === 0) return [];

	return rows
		.filter((row) => (row['Name'] ?? '').trim())
		.map(fmaRowToEntity);
}

const FMA_CREDIT_CATEGORY = 'Banken - In Österreich lizenzierte Banken';
const FMA_PAYMENT_CATEGORY =
	'Zahlungsinstitute - In Österreich lizenzierte Zahlungsinstitute';

async function parseFmaCategorized(
	input: ParseInput,
	fallbackCategory: string
): Promise<NormalizedEntity[]> {
	if (!input.text) throw new Error('FMA parser requires CSV text');

	const rows = parseCsv(input.text.replace(/^\uFEFF/, ''), ';');
	return rows
		.filter((row) => (row['Name'] ?? '').trim())
		.map((row) => {
			const entity = fmaRowToEntity(row);
			const category =
				(row['KATEGORIE'] ?? row['Kategorie'] ?? '').trim() || fallbackCategory;
			return { ...entity, categorie: category };
		});
}

/**
 * The FMA category-165 export does not contain the category column. All rows
 * belong to "Banken - In Österreich lizenzierte Banken", so tag them here to
 * make the category visible and filterable in the compare view.
 */
export async function parseFmaCreditEntities(input: ParseInput): Promise<NormalizedEntity[]> {
	return parseFmaCategorized(input, FMA_CREDIT_CATEGORY);
}

/** Payment exports can combine 1977 PIs and 2193 e-money institutions. */
export async function parseFmaPaymentEntities(input: ParseInput): Promise<NormalizedEntity[]> {
	return parseFmaCategorized(input, FMA_PAYMENT_CATEGORY);
}

function fmaRowToEntity(row: Record<string, string>): NormalizedEntity {
	const name = (row['Name'] ?? '').trim();
	const stadt = (row['Stadt/Ort'] ?? '').trim();
	const land = (row['Land'] ?? '').trim();

	return {
		siren: '',
		denomination: name || '(sans nom)',
		ville: stadt || null,
		pays: land || null,
		categorie: null,
		lei: null,
		source: 'fma',
		extra: {
			strasse: (row['Straße'] ?? '').trim() || null,
			plz: (row['PLZ'] ?? '').trim() || null,
			telefon: (row['Telefon'] ?? '').trim() || null,
			fax: (row['Fax'] ?? '').trim() || null,
			email: (row['E-Mail'] ?? '').trim() || null,
			website: (row['Website'] ?? '').trim() || null,
			bankleitzahl: (row['Bankleitzahl'] ?? '').trim() || null,
			firmenbuchnummer: (row['Firmenbuchnummer'] ?? '').trim() || null
		}
	};
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' '
};

function decodeHtmlEntities(value: string): string {
	return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
		if (entity.startsWith('#')) {
			const hexadecimal = entity[1]?.toLowerCase() === 'x';
			const codePoint = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
			return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
		}
		return HTML_NAMED_ENTITIES[entity.toLowerCase()] ?? match;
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

function parseFmaAddress(raw: string): {
	strasse: string | null;
	plz: string | null;
	stadt: string | null;
	land: string | null;
} {
	const parts = cleanHtmlText(raw)
		.split('|')
		.map((part) => part.trim());
	if (parts.length < 2) {
		return { strasse: parts[0] || null, plz: null, stadt: null, land: null };
	}

	const land = parts[parts.length - 1] || null;
	const strasse = parts[0] || null;
	const cityPart = parts.length >= 3 ? parts[1] : '';
	const match = cityPart.match(/^(\d{4,5})\s*(.*)$/);

	return {
		strasse,
		plz: match?.[1] ?? null,
		stadt: (match?.[2] || cityPart) || null,
		land
	};
}

function parseFmaLegal(raw: string): {
	bankleitzahl: string | null;
	firmenbuchnummer: string | null;
} {
	const text = cleanHtmlText(raw);
	return {
		bankleitzahl: text.match(/Bankleitzahl\s*:\s*([^\s]+)/i)?.[1] ?? null,
		firmenbuchnummer: text.match(/Firmenbuchnummer\s*:\s*([^\s]+)/i)?.[1] ?? null
	};
}

/**
 * A company can have several categories separated by <br> in the same <li>.
 * Joining them with commas keeps them usable by the existing tokenised
 * `categorie` filter.
 */
function parseFmaCategories(raw: string): string | null {
	const parts = raw
		.split(/<br\s*\/?>/i)
		.map((part) => cleanHtmlText(part))
		.filter(Boolean);
	return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Parses the FMA company database search page. Each company is a
 * `div.company-details-wrap` card with a name, category, address, and optional
 * contact/legal-information fields.
 */
export function parseFmaHtml(html: string): NormalizedEntity[] {
	const cards = html.split(/<div class="company-details-wrap">/i).slice(1);
	const entities: NormalizedEntity[] = [];
	const seen = new Set<string>();

	for (const card of cards) {
		const name = cleanHtmlText(
			card.match(/<div class="card-header"[\s\S]*?<span>([\s\S]*?)<\/span>/i)?.[1] ?? ''
		);
		if (!name) continue;

		const detailId = card.match(/\?id=(\d+)/)?.[1] ?? '';
		if (detailId) {
			if (seen.has(detailId)) continue;
			seen.add(detailId);
		}

		const category = parseFmaCategories(
			card.match(/<strong>Kategorie:<\/strong>([\s\S]*?)<\/li>/i)?.[1] ?? ''
		);
		const address = parseFmaAddress(
			card.match(/<strong>Adresse:<\/strong>([\s\S]*?)<\/li>/i)?.[1] ?? ''
		);
		const legal = parseFmaLegal(card);
		const contact = cleanHtmlText(
			card.match(/<strong>Kontakt:<\/strong>([\s\S]*?)<\/li>/i)?.[1] ?? ''
		);
		const telefon = contact.match(/Tel:\s*([^|]+)/i)?.[1]?.trim() || null;
		const emailText = cleanHtmlText(
			card.match(/<strong>E-Mail:<\/strong>([\s\S]*?)<\/li>/i)?.[1] ?? ''
		);
		const email = emailText && !emailText.includes('[email') ? emailText : null;
		const website =
			cleanHtmlText(card.match(/<strong>Web:<\/strong>([\s\S]*?)<\/li>/i)?.[1] ?? '') || null;

		entities.push({
			siren: '',
			denomination: name,
			ville: address.stadt,
			pays: address.land,
			categorie: category,
			lei: null,
			source: 'fma',
			extra: {
				fmaId: detailId || null,
				strasse: address.strasse,
				plz: address.plz,
				telefon,
				fax: null,
				email,
				website,
				bankleitzahl: legal.bankleitzahl,
				firmenbuchnummer: legal.firmenbuchnummer
			}
		});
	}

	return entities;
}

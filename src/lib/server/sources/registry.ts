import type { SourceDefinition, SourceColumnDef, SourceId, ParseInput } from './types';
import type { NormalizedEntity } from '$lib/types';
import { parseEbaEntities } from './eba-adapter';
import { parseRegafiEntities } from './regafi-adapter';
import { parseBafinEntities } from './bafin-adapter';
import { parseFmaCreditEntities, parseFmaEntities, parseFmaPaymentEntities } from './fma-adapter';

const EBA_COLUMNS: SourceColumnDef[] = [
	{ key: 'siren', label: 'ID', sortable: true, filterType: 'text-select' },
	{ key: 'denomination', label: 'Name', sortable: true, filterType: 'text' },
	{ key: 'ville', label: 'City', sortable: true, filterType: 'text-select' },
	{ key: 'pays', label: 'Country', sortable: true, filterType: 'select' },
	{ key: 'categorie', label: 'Category', sortable: true, filterType: 'select' },
	{ key: 'rolesSummary', label: 'PSD2 Roles', sortable: false, filterType: 'select' },
	{ key: 'rolesCountry', label: 'Role Country', sortable: false, filterType: 'select' },
	{ key: 'entityCode', label: 'Entity Code', sortable: true, filterType: 'text-select' },
		{ key: 'extra:entAut', label: 'Authorization', sortable: false, filterType: 'text-select' },
		{ key: 'extra:entAutStatus', label: 'Auth Status', sortable: true, filterType: 'select' },
	{ key: 'extra:comAut', label: 'Authority', sortable: true, filterType: 'select' },
	{ key: 'extra:ebaVersion', label: 'Version', sortable: false, filterType: 'text-select' }
];

const REGAFI_COLUMNS: SourceColumnDef[] = [
	{ key: 'cib', label: 'CIB', sortable: true, filterType: 'text-select' },
	{ key: 'siren', label: 'SIREN', sortable: true, filterType: 'text-select' },
	{ key: 'denomination', label: 'Denomination', sortable: true, filterType: 'text' },
	{ key: 'ville', label: 'Ville', sortable: true, filterType: 'text-select' },
	{ key: 'pays', label: 'Pays', sortable: true, filterType: 'select' },
	{ key: 'categorie', label: 'Categorie', sortable: true, filterType: 'select' },
	{ key: 'rolesSummary', label: 'Roles PSD2', sortable: false, filterType: 'select' },
	{ key: 'rolesCountry', label: 'Pays du role', sortable: false, filterType: 'select' },
	{ key: 'lei', label: 'LEI', sortable: true, filterType: 'text-select' },
	{ key: 'idReferentiel', label: 'ID referentiel', sortable: true, filterType: 'text-select' }
];

const BAFIN_COLUMNS: SourceColumnDef[] = [
	{ key: 'siren', label: 'BAK NR', sortable: true, filterType: 'text-select' },
	{ key: 'denomination', label: 'Name', sortable: true, filterType: 'text' },
	{ key: 'ville', label: 'Ort', sortable: true, filterType: 'text-select' },
	{ key: 'pays', label: 'Land', sortable: true, filterType: 'select' },
	{ key: 'categorie', label: 'Gattung', sortable: true, filterType: 'select' },
	{ key: 'lei', label: 'LEI', sortable: true, filterType: 'text-select' },
	{ key: 'rolesSummary', label: 'Roles PSD2', sortable: false, filterType: 'select' },
	{ key: 'rolesCountry', label: 'Pays du role', sortable: false, filterType: 'select' },
	{ key: 'extra:bafinId', label: 'BaFin-ID', sortable: true, filterType: 'text-select' },
	{ key: 'extra:regNr', label: 'REG NR', sortable: true, filterType: 'text-select' },
	{ key: 'erlaubnisseDetails', label: 'Erlaubnisse', sortable: false, filterType: 'text' }
];

const FMA_COLUMNS: SourceColumnDef[] = [
	{ key: 'denomination', label: 'Name', sortable: true, filterType: 'text' },
	{ key: 'ville', label: 'Stadt/Ort', sortable: true, filterType: 'text-select' },
	{ key: 'pays', label: 'Land', sortable: true, filterType: 'select' },
	{ key: 'extra:plz', label: 'PLZ', sortable: true, filterType: 'text-select' },
	{ key: 'extra:strasse', label: 'Strasse', sortable: true, filterType: 'text' },
	{ key: 'extra:bankleitzahl', label: 'Bankleitzahl', sortable: true, filterType: 'text-select' },
	{ key: 'extra:firmenbuchnummer', label: 'Firmenbuchnr.', sortable: true, filterType: 'text-select' },
	{ key: 'extra:website', label: 'Website', sortable: false, filterType: 'none' }
];

const FMA_CREDIT_COLUMNS: SourceColumnDef[] = [
	{ key: 'categorie', label: 'Kategorie', sortable: true, filterType: 'select' },
	...FMA_COLUMNS
];

const FMA_PAYMENT_COLUMNS: SourceColumnDef[] = [
	{ key: 'categorie', label: 'Kategorie', sortable: true, filterType: 'select' },
	...FMA_COLUMNS
];

/** Wraps a parse function so every entity carries the variant's source ID. */
function withSourceLabel(
	sourceId: SourceId,
	parseFn: (input: ParseInput) => Promise<NormalizedEntity[]>
): (input: ParseInput) => Promise<NormalizedEntity[]> {
	return async (input) => {
		const entities = await parseFn(input);
		return entities.map((e) => ({ ...e, source: sourceId }));
	};
}

const SOURCES: Partial<Record<SourceId, SourceDefinition>> = {
	eba: {
		id: 'eba',
		name: 'EBA',
		country: 'EU',
		accentColor: 'blue',
		uploadFormats: ['json'],
		columns: EBA_COLUMNS,
		parse: parseEbaEntities
	},
	'eba-credit': {
		id: 'eba-credit',
		name: 'EBA Credit',
		country: 'EU',
		accentColor: 'blue',
		uploadFormats: ['json'],
		columns: EBA_COLUMNS,
		parse: withSourceLabel('eba-credit', parseEbaEntities)
	},
	'eba-payment': {
		id: 'eba-payment',
		name: 'EBA Payment',
		country: 'EU',
		accentColor: 'purple',
		uploadFormats: ['json'],
		columns: EBA_COLUMNS,
		parse: withSourceLabel('eba-payment', parseEbaEntities)
	},
	regafi: {
		id: 'regafi',
		name: 'REGAFI',
		country: 'FR',
		accentColor: 'red',
		uploadFormats: ['json'],
		columns: REGAFI_COLUMNS,
		parse: parseRegafiEntities
	},
	'regafi-credit': {
		id: 'regafi-credit',
		name: 'REGAFI Credit',
		country: 'FR',
		accentColor: 'red',
		uploadFormats: ['json'],
		columns: REGAFI_COLUMNS,
		parse: withSourceLabel('regafi-credit', parseRegafiEntities)
	},
	'regafi-payment': {
		id: 'regafi-payment',
		name: 'REGAFI Payment',
		country: 'FR',
		accentColor: 'purple',
		uploadFormats: ['json'],
		columns: REGAFI_COLUMNS,
		parse: withSourceLabel('regafi-payment', parseRegafiEntities)
	},
	bafin: {
		id: 'bafin',
		name: 'BaFin',
		country: 'DE',
		accentColor: 'green',
		uploadFormats: ['csv'],
		columns: BAFIN_COLUMNS,
		parse: parseBafinEntities
	},
	'bafin-credit': {
		id: 'bafin-credit',
		name: 'BaFin Credit',
		country: 'DE',
		accentColor: 'green',
		uploadFormats: ['csv'],
		columns: BAFIN_COLUMNS,
		parse: withSourceLabel('bafin-credit', parseBafinEntities)
	},
	'bafin-payment': {
		id: 'bafin-payment',
		name: 'BaFin Payment',
		country: 'DE',
		accentColor: 'purple',
		uploadFormats: ['csv'],
		columns: BAFIN_COLUMNS,
		parse: withSourceLabel('bafin-payment', parseBafinEntities)
	},
	fma: {
		id: 'fma',
		name: 'FMA',
		country: 'AT',
		accentColor: 'amber',
		uploadFormats: ['csv'],
		columns: FMA_COLUMNS,
		parse: parseFmaEntities
	},
	'fma-credit': {
		id: 'fma-credit',
		name: 'FMA Credit',
		country: 'AT',
		accentColor: 'amber',
		uploadFormats: ['csv'],
		columns: FMA_CREDIT_COLUMNS,
		parse: withSourceLabel('fma-credit', parseFmaCreditEntities)
	},
	'fma-payment': {
		id: 'fma-payment',
		name: 'FMA Payment',
		country: 'AT',
		accentColor: 'purple',
		uploadFormats: ['csv'],
		columns: FMA_PAYMENT_COLUMNS,
		parse: withSourceLabel('fma-payment', parseFmaPaymentEntities)
	}
};

export function getSource(id: string): SourceDefinition | undefined {
	return SOURCES[id as SourceId];
}

export interface DownloadLink {
	url: string;
	label: string;
}

/**
 * Official page where the full register / export can be obtained.
 * These are intentionally links, not server-side downloads: BaFin has no
 * documented API, and the EBA CIR page does not expose the PIR-style ZIP
 * endpoint. The user downloads/exports there and uploads the file here.
 */
const DOWNLOAD_LINKS: Partial<Record<SourceId, DownloadLink>> = {
	eba: {
		url: 'https://eba.europa.eu/risk-and-data-analysis/data/registers',
		label: 'EBA registers'
	},
	'eba-credit': {
		url: 'https://euclid.eba.europa.eu/register/cir/disclaimer',
		label: 'CIR register'
	},
	'eba-payment': {
		url: 'https://euclid.eba.europa.eu/register/pir/registerDownload',
		label: 'Download PIR'
	},
	regafi: { url: 'https://www.regafi.fr/', label: 'REGAFI' },
	'regafi-credit': { url: 'https://www.regafi.fr/', label: 'REGAFI' },
	'regafi-payment': { url: 'https://www.regafi.fr/', label: 'REGAFI' },
	bafin: { url: 'https://portal.mvp.bafin.de/database/InstInfo/', label: 'BaFin UDB' },
	'bafin-credit': { url: 'https://portal.mvp.bafin.de/database/InstInfo/', label: 'BaFin UDB' },
	'bafin-payment': { url: 'https://portal.mvp.bafin.de/database/InstInfo/', label: 'BaFin UDB' },
	fma: { url: 'https://www.fma.gv.at/unternehmensdatenbank-suche/', label: 'FMA database' },
	'fma-credit': {
		url: 'https://www.fma.gv.at/unternehmensdatenbank-suche/',
		label: 'FMA database'
	},
	'fma-payment': {
		url: 'https://www.fma.gv.at/unternehmensdatenbank-suche/',
		label: 'FMA database'
	}
};

export function getDownloadLink(id: string): DownloadLink | undefined {
	return DOWNLOAD_LINKS[id as SourceId];
}

/** Sources with a working server-side download connector. */
const DOWNLOADABLE_SOURCES = new Set<SourceId>(['eba-credit', 'eba-payment', 'bafin-credit', 'bafin-payment', 'regafi']);

export function canDownloadSource(id: string): boolean {
	return DOWNLOADABLE_SOURCES.has(id as SourceId);
}

export function getColumnsForSource(id: string): SourceColumnDef[] {
	return getSource(id)?.columns ?? [];
}

export function getAllSources(): SourceDefinition[] {
	return Object.values(SOURCES);
}

export function getColumnKeySet(sourceId: string): Set<string> {
	return new Set(getColumnsForSource(sourceId).map((c) => c.key));
}

export function registerSource(source: SourceDefinition): void {
	SOURCES[source.id] = source;
}

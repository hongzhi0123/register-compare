import { json } from '@sveltejs/kit';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import unzipper from 'unzipper';
import { persistDatasetWithMeta, setActiveDataset } from '$lib/server/dataset-store';
import { downloadWithCurl, downloadWithInsecureHeaders } from '$lib/server/http-download';
import { canDownloadSource, getSource } from '$lib/server/sources/registry';
import { parseBafinZagDetail, parseBafinZagSearchPage } from '$lib/server/sources/bafin-zag-adapter';
import { parseFmaHtml } from '$lib/server/sources/fma-adapter';
import type { SourceDefinition } from '$lib/server/sources/types';
import type { NormalizedEntity, SourceId } from '$lib/types';

const CIR_SEARCH_URL = 'https://euclid.eba.europa.eu/register/api/search/entities';
const CIR_QUERY = { $and: [{ _messagetype: 'EUCLIDMD' }] };

const EBA_FILE_METADATA_URL = 'https://euclid.eba.europa.eu/register/api/filemetadata';

const BAFIN_REFERER = 'https://portal.mvp.bafin.de/database/InstInfo/sucheForm.do';
const BAFIN_UDB_CSV_URL =
	process.env.BAFIN_UDB_CSV_URL ??
	'https://portal.mvp.bafin.de/database/InstInfo/sucheForm.do?institutName=&institutRegNr=&d-4012550-e=1&institutBakNr=&6578706f7274=1&institutId=&kategorieId=&sucheButtonInstitut=Suche';

const REGAFI_EXPORT_URL =
	'https://www.regafi.fr/api/explore/v2.1/catalog/datasets/catalogue-banque/exports/json';

const FMA_SEARCH_URL =
	'https://www.fma.gv.at/unternehmensdatenbank-suche/?cname=&place=&bic=&category=&per_page=100&submitted=1';
const FMA_REFERER = 'https://www.fma.gv.at/unternehmensdatenbank-suche/';
const FMA_PAGE_SIZE = 100;

const BAFIN_ZAG_HOME = 'https://portal.mvp.bafin.de/database/ZahlInstInfo/';
const BAFIN_ZAG_SEARCH_URL =
	'https://portal.mvp.bafin.de/database/ZahlInstInfo/suche.do?nameZahlungsinstitutButton=Suche+ZAG-Institute&d-4036871-p=1';

async function downloadEbaCredit(source: SourceDefinition): Promise<{ datasetId: string; count: number }> {
	// The CIR UI sends _messagetype=EUCLIDMD; without it the shared search
	// endpoint only returns PIR entities.
	const response = await fetch(CIR_SEARCH_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify(CIR_QUERY),
		signal: AbortSignal.timeout(120000)
	});

	if (!response.ok) {
		throw new Error(`EBA CIR API error (${response.status})`);
	}

	const text = await response.text();
	let payload: unknown;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new Error('EBA CIR API returned invalid JSON');
	}

	if (!Array.isArray(payload) || payload.length === 0) {
		throw new Error('EBA CIR API returned no entities');
	}

	const entities = await source.parse({ type: 'json', text });
	if (entities.length === 0) {
		throw new Error('No entities parsed from the EBA CIR response');
	}

	const stored = await persistDatasetWithMeta('eba-credit', entities, {
		method: 'download',
		sourceUrl: CIR_SEARCH_URL,
		format: 'json',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('eba-credit', stored.datasetId);
	} catch (error) {
		console.error('[EBA-CREDIT] DOWNLOAD ACTIVATE ERROR:', error);
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

async function downloadEbaPayment(
	source: SourceDefinition
): Promise<{ datasetId: string; count: number }> {
	const metadataResponse = await fetch(EBA_FILE_METADATA_URL, {
		headers: { accept: 'application/json' },
		signal: AbortSignal.timeout(30000)
	});
	if (!metadataResponse.ok) {
		throw new Error(`EBA register metadata error (${metadataResponse.status})`);
	}

	const metadata = (await metadataResponse.json()) as {
		golden_copy_path_context?: string;
		latest_version_relative_zip_path?: string;
		sha256_hash?: string;
		timestamp?: string;
		latest_version_relative_zip_size?: string;
	};

	if (!metadata.golden_copy_path_context || !metadata.latest_version_relative_zip_path) {
		throw new Error('EBA register metadata is missing the ZIP path');
	}

	const zipUrl = new URL(
		metadata.latest_version_relative_zip_path,
		metadata.golden_copy_path_context
	).toString();
	const directory = join(process.cwd(), '.data', 'raw', 'eba-payment', String(Date.now()));
	const zipPath = join(directory, 'download.zip');
	const jsonPath = join(directory, 'download.json');

	const downloaded = await downloadWithInsecureHeaders(zipUrl, zipPath, {
		headers: { accept: 'application/zip' },
		timeoutMs: 300000
	});

	if (!downloaded.contentType?.includes('zip')) {
		throw new Error(`EBA PIR download returned ${downloaded.contentType ?? 'an unknown content type'}`);
	}

	const hash = createHash('sha256');
	for await (const chunk of createReadStream(zipPath)) {
		hash.update(chunk);
	}
	const digest = hash.digest('hex');
	if (metadata.sha256_hash && digest !== metadata.sha256_hash) {
		throw new Error(`EBA PIR ZIP checksum mismatch (${digest} != ${metadata.sha256_hash})`);
	}

	const archive = await unzipper.Open.file(zipPath);
	const jsonEntry = archive.files.find((entry) => entry.path.endsWith('.json'));
	if (!jsonEntry) {
		throw new Error('EBA PIR ZIP does not contain a JSON file');
	}
	await pipeline(jsonEntry.stream(), createWriteStream(jsonPath));

	const entities = await source.parse({
		type: 'json',
		stream: Readable.toWeb(createReadStream(jsonPath)) as ReadableStream
	});
	if (entities.length === 0) {
		throw new Error('No entities parsed from the EBA PIR JSON');
	}

	const stored = await persistDatasetWithMeta('eba-payment', entities, {
		method: 'download',
		sourceUrl: zipUrl,
		format: 'json',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('eba-payment', stored.datasetId);
	} catch (error) {
		console.error('[EBA-PAYMENT] DOWNLOAD ACTIVATE ERROR:', error);
	}

	// The ZIP is kept for audit; the 221 MB extracted JSON can be removed.
	try {
		await unlink(jsonPath);
	} catch {
		// Ignore cleanup errors.
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

async function downloadBafinCredit(source: SourceDefinition): Promise<{ datasetId: string; count: number }> {
	const filePath = join(
		process.cwd(),
		'.data',
		'raw',
		'bafin-credit',
		`${Date.now()}-udb.csv`
	);

	const downloaded = await downloadWithInsecureHeaders(BAFIN_UDB_CSV_URL, filePath, {
		headers: {
			accept: 'text/csv,text/plain,*/*',
			referer: BAFIN_REFERER
		}
	});

	if (!downloaded.contentType?.includes('csv')) {
		throw new Error(`BaFin export returned ${downloaded.contentType ?? 'an unknown content type'}`);
	}

	const text = await readFile(downloaded.filePath, 'utf-8');
	const entities = await source.parse({ type: 'csv', text });
	if (entities.length === 0) {
		throw new Error('No companies parsed from the BaFin UDB export');
	}

	const stored = await persistDatasetWithMeta('bafin-credit', entities, {
		method: 'download',
		sourceUrl: downloaded.finalUrl,
		format: 'csv',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('bafin-credit', stored.datasetId);
	} catch (error) {
		console.error('[BAFIN-CREDIT] DOWNLOAD ACTIVATE ERROR:', error);
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

async function downloadRegafi(source: SourceDefinition): Promise<{ datasetId: string; count: number }> {
	const filePath = join(
		process.cwd(),
		'.data',
		'raw',
		'regafi',
		`${Date.now()}-catalogue-banque.json`
	);

	const downloaded = await downloadWithInsecureHeaders(REGAFI_EXPORT_URL, filePath, {
		headers: { accept: 'application/json' }
	});

	if (!downloaded.contentType?.includes('json')) {
		throw new Error(`REGAFI export returned ${downloaded.contentType ?? 'an unknown content type'}`);
	}

	const text = await readFile(downloaded.filePath, 'utf-8');
	const entities = await source.parse({ type: 'json', text });
	if (entities.length === 0) {
		throw new Error('No entities parsed from the REGAFI export');
	}

	const stored = await persistDatasetWithMeta('regafi', entities, {
		method: 'download',
		sourceUrl: REGAFI_EXPORT_URL,
		format: 'json',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('regafi', stored.datasetId);
	} catch (error) {
		console.error('[REGAFI] DOWNLOAD ACTIVATE ERROR:', error);
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

function fmaPageUrl(page: number): string {
	return page <= 1 ? FMA_SEARCH_URL : `${FMA_SEARCH_URL}&to=${page}`;
}

async function downloadFmaPage(page: number, directory: string): Promise<string> {
	const filePath = join(directory, `page-${String(page).padStart(3, '0')}.html`);
	const cookieJar = join(directory, 'cookies.txt');
	let lastError: unknown;

	for (let attempt = 1; attempt <= 2; attempt += 1) {
		try {
			const downloaded = await downloadWithCurl(fmaPageUrl(page), filePath, {
				headers: {
					accept: 'text/html,application/xhtml+xml,*/*',
					'accept-language': 'de-AT,de;q=0.9,en;q=0.8',
					referer: FMA_REFERER
				},
				cookieJar,
				timeoutMs: 60000
			});
			if (!downloaded.contentType?.includes('html')) {
				throw new Error(`FMA page returned ${downloaded.contentType ?? 'an unknown content type'}`);
			}
			return readFile(filePath, 'utf-8');
		} catch (error) {
			lastError = error;
			if (attempt < 2) {
				await new Promise((resolve) => setTimeout(resolve, 400));
			}
		}
	}

	throw lastError instanceof Error ? lastError : new Error('FMA page download failed');
}

function bafinZagPageUrl(tablePrefix: string, page: number): string {
	const url = new URL('https://portal.mvp.bafin.de/database/ZahlInstInfo/suche.do');
	url.searchParams.set('nameZahlungsinstitutButton', 'Suche ZAG-Institute');
	url.searchParams.set(`${tablePrefix}-p`, String(page));
	return url.toString();
}

async function fetchBafinZagPage(
	url: string,
	filePath: string,
	referer: string,
	cookieJar: string
): Promise<string> {
	const downloaded = await downloadWithCurl(url, filePath, {
		headers: {
			accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
			'accept-language': 'de-DE,de;q=0.9,en;q=0.8',
			referer
		},
		cookieJar,
		timeoutMs: 60000
	});
	if (!downloaded.contentType?.includes('html')) {
		throw new Error(`BaFin ZAG returned ${downloaded.contentType ?? 'an unknown content type'}`);
	}
	return readFile(filePath, 'utf-8');
}

function humanDelay(): Promise<void> {
	// 1.8–3.2 seconds: one request at a time, similar to a person opening pages.
	const milliseconds = 1800 + Math.floor(Math.random() * 1400);
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function downloadBafinPayment(
	source: SourceDefinition
): Promise<{ datasetId: string; count: number }> {
	const directory = join(process.cwd(), '.data', 'raw', 'bafin-payment', String(Date.now()));
	const cookieJar = join(directory, 'cookies.txt');
	const firstPath = join(directory, 'page-001.html');

	const firstHtml = await fetchBafinZagPage(
		BAFIN_ZAG_SEARCH_URL,
		firstPath,
		BAFIN_ZAG_HOME,
		cookieJar
	);
	const firstPage = parseBafinZagSearchPage(firstHtml);
	if (firstPage.items.length === 0) {
		throw new Error('No companies found in the BaFin ZAG register');
	}

	const tablePrefix = firstPage.tablePrefix ?? 'd-4036871';
	const items = new Map(firstPage.items.map((item) => [item.id, item]));

	for (let page = 2; page <= firstPage.maxPage; page += 1) {
		await humanDelay();
		const pagePath = join(directory, `page-${String(page).padStart(3, '0')}.html`);
		const html = await fetchBafinZagPage(
			bafinZagPageUrl(tablePrefix, page),
			pagePath,
			bafinZagPageUrl(tablePrefix, page - 1),
			cookieJar
		);
		const parsed = parseBafinZagSearchPage(html);
		const newItems = parsed.items.filter((item) => !items.has(item.id));
		if (newItems.length === 0) {
			throw new Error(
				`BaFin ZAG pagination did not advance beyond page ${page - 1}; aborting to avoid a partial snapshot`
			);
		}
		for (const item of newItems) items.set(item.id, item);
	}

	const entities: NormalizedEntity[] = [];
	const itemList = [...items.values()];
	for (const [index, item] of itemList.entries()) {
		await humanDelay();
		const detailPath = join(directory, `detail-${item.id}.html`);
		const html = await fetchBafinZagPage(
			`https://portal.mvp.bafin.de/database/ZahlInstInfo/zahlinst.do?id=${item.id}`,
			detailPath,
			bafinZagPageUrl(tablePrefix, 1),
			cookieJar
		);
		const entity = parseBafinZagDetail(html);
		if (entity.denomination === '(sans nom)') entity.denomination = item.name;
		entity.source = 'bafin-payment';
		entities.push(entity);
		console.log(`[BAFIN-ZAG] detail ${index + 1}/${itemList.length}: ${item.name}`);
	}

	if (entities.length === 0) {
		throw new Error('No companies parsed from the BaFin ZAG register');
	}

	const stored = await persistDatasetWithMeta('bafin-payment', entities, {
		method: 'download',
		sourceUrl: BAFIN_ZAG_SEARCH_URL,
		format: 'html',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('bafin-payment', stored.datasetId);
	} catch (error) {
		console.error('[BAFIN-ZAG] DOWNLOAD ACTIVATE ERROR:', error);
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

async function downloadFma(): Promise<{ datasetId: string; count: number }> {
	const directory = join(process.cwd(), '.data', 'raw', 'fma', String(Date.now()));
	const firstHtml = await downloadFmaPage(1, directory);

	const totalMatch = firstHtml.match(/([\d.,]+)\s+Gefundene Unternehmen/i);
	const total = totalMatch ? Number(totalMatch[1].replace(/[.,]/g, '')) : 0;
	const totalPages = total > 0 ? Math.ceil(total / FMA_PAGE_SIZE) : 1;

	const pageEntities: NormalizedEntity[][] = new Array(totalPages);
	pageEntities[0] = parseFmaHtml(firstHtml);

	for (let page = 2; page <= totalPages; page += 1) {
		const html = await downloadFmaPage(page, directory);
		pageEntities[page - 1] = parseFmaHtml(html);
		// Be polite to the FMA site and avoid tripping its rate limiting.
		await new Promise((resolve) => setTimeout(resolve, 150));
	}

	const entities: NormalizedEntity[] = [];
	const seen = new Set<string>();
	for (const page of pageEntities) {
		for (const entity of page ?? []) {
			const key =
				entity.extra?.fmaId ||
				`${entity.denomination}|${entity.ville ?? ''}|${entity.extra?.plz ?? ''}`;
			if (seen.has(key)) continue;
			seen.add(key);
			entities.push(entity);
		}
	}

	if (entities.length === 0) {
		throw new Error('No companies parsed from the FMA company database');
	}

	const stored = await persistDatasetWithMeta('fma', entities, {
		method: 'download',
		sourceUrl: FMA_SEARCH_URL,
		format: 'html',
		createdAt: new Date().toISOString()
	});

	try {
		await setActiveDataset('fma', stored.datasetId);
	} catch (error) {
		console.error('[FMA] DOWNLOAD ACTIVATE ERROR:', error);
	}

	return { datasetId: stored.datasetId, count: stored.count };
}

export async function POST({ params }) {
	const source = getSource(params.source);
	if (!source) {
		return json({ success: false, error: `Source inconnue: ${params.source}` }, { status: 404 });
	}

	if (!canDownloadSource(params.source)) {
		return json(
			{ success: false, error: "Le téléchargement n'est pas encore disponible pour cette source." },
			{ status: 501 }
		);
	}

	try {
		let result: { datasetId: string; count: number };

		if (params.source === 'eba-credit') {
			result = await downloadEbaCredit(source);
		} else if (params.source === 'eba-payment') {
			result = await downloadEbaPayment(source);
		} else if (params.source === 'bafin-credit') {
			result = await downloadBafinCredit(source);
		} else if (params.source === 'bafin-payment') {
			result = await downloadBafinPayment(source);
		} else if (params.source === 'regafi') {
			result = await downloadRegafi(source);
		} else if (params.source === 'fma') {
			result = await downloadFma();
		} else {
			return json(
				{ success: false, error: "Le téléchargement n'est pas encore disponible pour cette source." },
				{ status: 501 }
			);
		}

		return json({ success: true, ...result });
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Erreur inconnue';
		console.error(`[${params.source.toUpperCase()}] DOWNLOAD ERROR:`, message);
		return json({ success: false, error: message }, { status: 502 });
	}
}

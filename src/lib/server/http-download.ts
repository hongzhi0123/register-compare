import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DEFAULT_USER_AGENT =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface DownloadResult {
	filePath: string;
	bytes: number;
	contentType: string | null;
	finalUrl: string;
}

interface DownloadOptions {
	headers?: Record<string, string>;
	maxRedirects?: number;
	timeoutMs?: number;
}

/**
 * Download a URL to a file using Node's HTTP parser with header validation
 * relaxed. BaFin's export endpoint sends a response header containing a
 * line-feed, which makes the standard fetch/undici client reject the response.
 */
export async function downloadWithInsecureHeaders(
	url: string,
	filePath: string,
	options: DownloadOptions = {}
): Promise<DownloadResult> {
	await mkdir(dirname(filePath), { recursive: true });
	return downloadInternal(
		url,
		filePath,
		options.headers ?? {},
		options.maxRedirects ?? 5,
		options.timeoutMs ?? 120000
	);
}

interface CurlDownloadOptions {
	headers?: Record<string, string>;
	cookieJar?: string;
	timeoutMs?: number;
}

/**
 * Download a URL with the system curl binary. Some public sites (FMA) put a
 * Cloudflare challenge in front of Node's TLS fingerprint while allowing curl.
 */
export async function downloadWithCurl(
	url: string,
	filePath: string,
	options: CurlDownloadOptions = {}
): Promise<DownloadResult> {
	await mkdir(dirname(filePath), { recursive: true });

	const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
	const timeoutMs = options.timeoutMs ?? 60000;
	const args = [
		'-sS',
		'-L',
		'--max-time',
		String(Math.ceil(timeoutMs / 1000)),
		'-A',
		DEFAULT_USER_AGENT,
		'-o',
		filePath,
		'-w',
		'%{http_code} %{content_type}'
	];

	if (options.cookieJar) {
		args.push('-c', options.cookieJar, '-b', options.cookieJar);
	}

	for (const [key, value] of Object.entries(options.headers ?? {})) {
		if (key.toLowerCase() === 'user-agent') continue;
		args.push('-H', `${key}: ${value}`);
	}

	args.push(url);

	try {
		const { stdout } = await execFileAsync(curl, args, {
			windowsHide: true,
			timeout: timeoutMs + 5000,
			maxBuffer: 1024 * 1024
		});
		const output = stdout.trim();
		const match = output.match(/^(\d{3})\s+(.+)$/);
		if (!match) {
			throw new Error(`Unexpected curl output: ${output}`);
		}

		const status = Number(match[1]);
		const contentType = match[2].trim();
		if (status < 200 || status >= 300) {
			throw new Error(`Download failed with HTTP ${status}`);
		}

		const info = await stat(filePath);
		return { filePath, bytes: info.size, contentType, finalUrl: url };
	} catch (error) {
		if (error instanceof Error) throw error;
		throw new Error(String(error));
	}
}

async function downloadInternal(
	url: string,
	filePath: string,
	headers: Record<string, string>,
	redirectsLeft: number,
	timeoutMs: number
): Promise<DownloadResult> {
	const parsed = new URL(url);
	const request = parsed.protocol === 'http:' ? httpRequest : httpsRequest;

	return new Promise<DownloadResult>((resolve, reject) => {
		const req = request(
			{
				protocol: parsed.protocol,
				hostname: parsed.hostname,
				port: parsed.port || undefined,
				path: parsed.pathname + parsed.search,
				method: 'GET',
				// Required for BaFin: its response contains an invalid header value.
				insecureHTTPParser: true,
				headers: {
					'user-agent':
						'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
					accept: '*/*',
					'accept-encoding': 'identity',
					...headers
				}
			},
			(res) => {
				const status = res.statusCode ?? 0;
				const location = res.headers.location;

				if (status >= 300 && status < 400 && location && redirectsLeft > 0) {
					res.resume();
					const nextUrl = new URL(location, url).toString();
					resolve(downloadInternal(nextUrl, filePath, headers, redirectsLeft - 1, timeoutMs));
					return;
				}

				if (status < 200 || status >= 300) {
					res.resume();
					reject(new Error(`Download failed with HTTP ${status}`));
					return;
				}

				const contentType =
					typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : null;

				pipeline(res, createWriteStream(filePath))
					.then(async () => {
						const info = await stat(filePath);
						resolve({ filePath, bytes: info.size, contentType, finalUrl: url });
					})
					.catch(reject);
			}
		);

		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error(`Download timed out after ${timeoutMs} ms`));
		});
		req.on('error', reject);
		req.end();
	});
}

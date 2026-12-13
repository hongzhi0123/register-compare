import { json } from '@sveltejs/kit';
import { canDownloadSource, getAllSources, getDownloadLink } from '$lib/server/sources/registry';

export function GET() {
	const sources = getAllSources().map((s) => {
		const download = getDownloadLink(s.id);
		return {
			id: s.id,
			name: s.name,
			country: s.country,
			accentColor: s.accentColor,
			uploadFormats: s.uploadFormats,
			columns: s.columns,
			downloadUrl: download?.url ?? null,
			downloadLabel: download?.label ?? null,
			downloadSupported: canDownloadSource(s.id)
		};
	});

	return json(sources);
}

// Opening files from a link: the address parameters, the URL checks, and the download.

/** The address parameters, in the order their files open. */
export const LINK_PARAMS = ['preset', 'regex', 'chat'] as const;

export const LINK_MAX_BYTES = 20 * 1024 * 1024;
export const LINK_TIMEOUT_MS = 20_000;
/** Time for the second request that tells a blocked read from a server that didn't answer. */
const PROBE_TIMEOUT_MS = 5000;

export interface LinkedFile {
    fileName: string;
    text: string;
}

/** The links in the app's address. A `+` stays a plus, since file names use it. */
export function linksFromAddress(search: string): string[] {
    const params = new URLSearchParams(search.replace(/\+/g, '%2B'));
    return LINK_PARAMS.flatMap((name) => params.getAll(name)).filter((link) => link.trim());
}

/** The app's address without the link parameters. Anything else in it stays. */
export function addressWithoutLinks(href: string): string {
    const url = new URL(href);
    const kept = url.search
        .slice(1)
        .split('&')
        .filter((part) => part && !(LINK_PARAMS as readonly string[]).includes(part.split('=')[0]!));
    url.search = kept.join('&');
    return url.href;
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/**
 * Checks a link and returns the URL to download. A GitHub page link becomes the address of its
 * raw file, since the page itself is HTML. Throws with a message for the user.
 */
export function resolveLink(link: string, appHostname: string): URL {
    let url: URL;
    try {
        url = new URL(link.trim());
    } catch {
        throw new Error('This is not a full web address. A link starts with https://.');
    }
    const local = url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname);
    if (local && !LOCAL_HOSTS.includes(appHostname)) {
        throw new Error('Links to this computer work only when the app runs on this computer too.');
    }
    if (url.protocol !== 'https:' && !local) throw new Error('A link must start with https://.');
    if (url.username || url.password) throw new Error('A link with a user name or password in it does not open.');
    url.hash = '';

    if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
        const page = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
        if (page) return new URL(`https://raw.githubusercontent.com/${page[1]}/${page[2]}/${page[3]}`);
    }
    return url;
}

/** The file name at the end of a URL's path, decoded. */
export function fileNameFromUrl(url: URL): string {
    const last = url.pathname.split('/').filter(Boolean).at(-1);
    if (!last) return url.hostname;
    try {
        // An encoded slash would make the name a path.
        return decodeURIComponent(last).replace(/[/\\]/g, '_');
    } catch {
        return last;
    }
}

/** A link's name for messages: its file name, or the link itself when it isn't a URL. */
export function linkName(link: string): string {
    try {
        return fileNameFromUrl(new URL(link.trim()));
    } catch {
        return link.trim();
    }
}

/** GitHub sends no cross-origin header with release files, so no other site can read them. */
function isGitHubRelease(url: URL): boolean {
    return /^(www\.)?github\.com$/.test(url.hostname) && /^\/[^/]+\/[^/]+\/releases\/(latest\/)?download\//.test(url.pathname);
}

/**
 * Whether the server answers a request whose response the page can't read. The browser gives a
 * blocked read and an unreachable server the same error, and only a blocked server answers this.
 */
async function answersUnreadable(url: URL, fetcher: typeof fetch): Promise<boolean> {
    try {
        await fetcher(url, {
            method: 'HEAD',
            mode: 'no-cors',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        return true;
    } catch {
        return false;
    }
}

export interface FetchLinkOptions {
    appHostname: string;
    fetcher?: typeof fetch;
    maxBytes?: number;
    timeoutMs?: number;
}

/** Downloads a linked file. Throws with the reason, for the user. */
export async function fetchLinkedFile(link: string, options: FetchLinkOptions): Promise<LinkedFile> {
    const { appHostname, fetcher = fetch, maxBytes = LINK_MAX_BYTES, timeoutMs = LINK_TIMEOUT_MS } = options;
    const url = resolveLink(link, appHostname);
    if (isGitHubRelease(url)) {
        throw new Error("GitHub blocks other sites from reading release downloads. Use the link of the file's page in the repository. You can also download the file and open it from your computer.");
    }
    const tooLarge = () => new Error(`The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB, the limit for links. Download it and open it from your computer.`);
    const signal = AbortSignal.timeout(timeoutMs);
    let answered = false;
    try {
        const response = await fetcher(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
        answered = true;
        if (!response.ok) {
            throw new Error(
                response.status === 404
                    ? "The server has no public file at this address (error 404). A private file gives the same error."
                    : `The server answered with error ${response.status}. A link works only for a public file.`,
            );
        }
        if (Number(response.headers.get('content-length')) > maxBytes) {
            void response.body?.cancel();
            throw tooLarge();
        }
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        let size = 0;
        const reader = response.body?.getReader();
        while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                void reader.cancel();
                throw tooLarge();
            }
            chunks.push(value);
        }
        // Blob.text() decodes as File.text() does, so a linked file reads like a dropped one.
        return { fileName: fileNameFromUrl(url), text: await new Blob(chunks).text() };
    } catch (error) {
        if (signal.aborted) throw new Error(`The file didn't finish downloading in ${Math.round(timeoutMs / 1000)} seconds.`, { cause: error });
        // fetch reports every network failure as a TypeError without a reason.
        if (!(error instanceof TypeError)) throw error;
        if (answered) throw new Error('The connection closed before the file finished downloading.', { cause: error });
        if (await answersUnreadable(url, fetcher)) {
            throw new Error(`${url.hostname} blocks other sites from reading this file. Download it and open it from your computer.`, { cause: error });
        }
        throw new Error(`The browser couldn't read from ${url.hostname}. Check the address and your connection. Some servers also block other sites this way.`, { cause: error });
    }
}

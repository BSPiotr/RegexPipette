import { describe, expect, it } from 'vitest';
import { addressWithoutLinks, fetchLinkedFile, fileNameFromUrl, linksFromAddress, linkName, resolveLink } from '../src/ui/links.ts';

const PAGES = 'bspiotr.github.io';
const resolve = (link: string, app = PAGES) => resolveLink(link, app).href;

describe('link checks', () => {
    it('accepts https links', () => {
        expect(resolve('https://example.com/a.json')).toBe('https://example.com/a.json');
        expect(resolve('  https://example.com/a.json?v=2#top ')).toBe('https://example.com/a.json?v=2');
    });

    it('rejects other addresses', () => {
        for (const link of ['http://example.com/a.json', 'file:///C:/a.json', 'data:text/plain,a', 'javascript:alert(1)', 'blob:https://example.com/1']) {
            expect(() => resolve(link), link).toThrow('must start with https://');
        }
        for (const link of ['a.json', '/a.json', 'example.com/a.json', '']) expect(() => resolve(link), link).toThrow('not a full web address');
        expect(() => resolve('https://me:secret@example.com/a.json')).toThrow('user name or password');
    });

    it('accepts http links to this computer only when the app runs there', () => {
        for (const link of ['http://localhost:8080/a.json', 'http://127.0.0.1/a.json']) {
            expect(resolve(link, 'localhost')).toBe(link);
            expect(resolve(link, '127.0.0.1')).toBe(link);
            expect(() => resolve(link)).toThrow('only when the app runs on this computer');
        }
        expect(() => resolve('http://localhost.example.com/a.json', 'localhost')).toThrow('must start with https://');
    });
});

describe('GitHub links', () => {
    it('turns a page link into its raw file', () => {
        expect(resolve('https://github.com/BSPiotr/Frankensteins-Bride/blob/main/Frankensteins-Bride_Beta_3.1.2.json')).toBe(
            'https://raw.githubusercontent.com/BSPiotr/Frankensteins-Bride/main/Frankensteins-Bride_Beta_3.1.2.json',
        );
        expect(resolve('https://github.com/o/r/blob/v1.0/a%20folder/My%20preset.json?plain=1#L10')).toBe('https://raw.githubusercontent.com/o/r/v1.0/a%20folder/My%20preset.json');
        expect(resolve('https://github.com/o/r/raw/main/a.json')).toBe('https://raw.githubusercontent.com/o/r/main/a.json');
    });

    it('leaves other links alone', () => {
        for (const link of ['https://raw.githubusercontent.com/o/r/main/a.json', 'https://github.com/o/r', 'https://example.com/o/r/blob/main/a.json']) expect(resolve(link)).toBe(link);
    });
});

describe('file names from links', () => {
    it('takes the decoded end of the path', () => {
        const name = (link: string) => fileNameFromUrl(new URL(link));
        expect(name("https://example.com/files/Frankenstein's%20Bride.json?x=1")).toBe("Frankenstein's Bride.json");
        expect(name('https://example.com/%E2%98%80%EF%B8%8F%20Sola.json')).toBe('☀️ Sola.json');
        expect(name('https://example.com/ST.+.Tavo.json')).toBe('ST.+.Tavo.json');
        expect(name('https://example.com/100%.json')).toBe('100%.json');
        expect(name('https://example.com/a%2Fb.json')).toBe('a_b.json');
        expect(name('https://example.com/')).toBe('example.com');
        expect(linkName('not a link')).toBe('not a link');
    });
});

describe('the app address', () => {
    it('lists links in opening order and keeps a plus', () => {
        expect(linksFromAddress('?chat=https://e.com/c.jsonl&preset=https://e.com/ST.+.a%20b.json&regex=https%3A%2F%2Fe.com%2Fr.json&x=1')).toEqual([
            'https://e.com/ST.+.a b.json',
            'https://e.com/r.json',
            'https://e.com/c.jsonl',
        ]);
        expect(linksFromAddress('?preset=')).toEqual([]);
    });

    it('removes only the link parameters', () => {
        expect(addressWithoutLinks('https://e.com/RegexPipette/?preset=https://a&x=1&chat=b#top')).toBe('https://e.com/RegexPipette/?x=1#top');
        expect(addressWithoutLinks('https://e.com/RegexPipette/?preset=a')).toBe('https://e.com/RegexPipette/');
    });
});

describe('downloading a link', () => {
    const link = 'https://example.com/My%20preset.json';
    const get = (fetcher: typeof fetch, more = {}) => fetchLinkedFile(link, { appHostname: PAGES, fetcher, ...more });

    it('returns the name and text, and sends no cookies or referrer', async () => {
        let init: RequestInit | undefined;
        const file = await get(async (_url, i) => {
            init = i;
            return new Response('{"é": 1}');
        });
        expect(file).toEqual({ fileName: 'My preset.json', text: '{"é": 1}' });
        expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    });

    it('stops at the size limit, with or without a content-length header', async () => {
        const mb = 1024 * 1024;
        await expect(get(async () => new Response('x', { headers: { 'content-length': String(3 * mb) } }), { maxBytes: 2 * mb })).rejects.toThrow('larger than 2 MB');
        let sent = 0;
        const endless = new ReadableStream({ pull: (c) => (sent++, c.enqueue(new Uint8Array(mb))) });
        await expect(get(async () => new Response(endless), { maxBytes: 2 * mb })).rejects.toThrow('larger than 2 MB');
        expect(sent).toBeLessThan(6);
    });

    it('stops at the time limit', async () => {
        const never: typeof fetch = (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)));
        await expect(get(never, { timeoutMs: 30 })).rejects.toThrow("didn't finish downloading");
    });

    it('names the cause of a failure', async () => {
        await expect(get(async () => new Response('', { status: 404 }))).rejects.toThrow('error 404');
        await expect(get(async () => new Response('', { status: 500 }))).rejects.toThrow('error 500');
        const blocked: typeof fetch = async (_url, init) => {
            if (init?.mode === 'no-cors') return new Response();
            throw new TypeError('Failed to fetch');
        };
        await expect(get(blocked)).rejects.toThrow('example.com blocks other sites from reading this file');
        const down: typeof fetch = async () => {
            throw new TypeError('Failed to fetch');
        };
        await expect(get(down)).rejects.toThrow("couldn't read from example.com");
    });

    it('explains GitHub release links without a request', async () => {
        const release = 'https://github.com/BSPiotr/Frankensteins-Bride/releases/download/Beta-3.1/a.json';
        const fetcher: typeof fetch = async () => expect.fail('no request expected');
        await expect(fetchLinkedFile(release, { appHostname: PAGES, fetcher })).rejects.toThrow('GitHub blocks other sites from reading release downloads');
    });
});

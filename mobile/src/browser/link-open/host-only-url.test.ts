import { describe, expect, it } from 'vitest'
import { isHostOnlyUrl, isWebLinkUrl } from './host-only-url'

describe('isHostOnlyUrl', () => {
  it.each([
    'http://localhost:3000',
    'https://LOCALHOST/',
    'http://app.localhost:5173/x',
    'http://127.0.0.1:8080',
    'http://127.5.6.7',
    'http://0.0.0.0:3000',
    'http://[::1]:3000',
    'http://[::]:3000',
    'http://devbox.local/',
    'http://printer.lan',
    'http://nas.home.arpa',
    'http://svc.internal:9000',
    'http://box.tail1234.ts.net:8080',
    'http://devbox:3000',
    'http://10.0.0.5',
    'http://172.16.0.1',
    'http://172.31.255.255',
    'http://192.168.1.20:8123',
    'http://100.64.0.1',
    'http://100.127.255.254',
    'http://169.254.10.10',
    'http://[fe80::1]/',
    'http://[fd12:3456::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://localhost./'
  ])('treats %s as host-only', (url) => {
    expect(isHostOnlyUrl(url)).toBe(true)
  })

  it.each([
    'https://example.com',
    'https://github.com/stablyai/orca',
    'http://172.15.0.1',
    'http://172.32.0.1',
    'http://100.63.255.255',
    'http://100.128.0.1',
    'http://8.8.8.8',
    'http://192.169.0.1',
    'http://[2001:db8::1]/',
    'http://[2606:4700::1111]/',
    'https://localhost.example.com',
    'https://notlocal.com',
    'mailto:me@devbox.local',
    'ftp://localhost/file',
    'not a url',
    ''
  ])('treats %s as public or not a web link', (url) => {
    expect(isHostOnlyUrl(url)).toBe(false)
  })
})

describe('isWebLinkUrl', () => {
  it('accepts http and https only', () => {
    expect(isWebLinkUrl('https://example.com')).toBe(true)
    expect(isWebLinkUrl('HTTP://example.com')).toBe(true)
    expect(isWebLinkUrl('mailto:a@b.c')).toBe(false)
    expect(isWebLinkUrl('tel:123')).toBe(false)
    expect(isWebLinkUrl('slack://open')).toBe(false)
  })
})

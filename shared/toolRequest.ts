// Replace this address when the developer mailbox is ready.
export const developerEmail = 'developer@example.invalid';

export function requestMailto(subject: string, body: string) {
  return 'mailto:' + developerEmail + '?subject=' + encodeURIComponent(subject.replace(/[\r\n]/g, ' ')) +
    '&body=' + encodeURIComponent(body.replace(/\r?\n/g, '\r\n'));
}

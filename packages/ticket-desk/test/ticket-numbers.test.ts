import { describe, expect, it } from 'vitest';
import { createTicketNumbers } from '../src';

describe('ticket numbers of each system', () => {
  it('INC- and REQ-: accepts what people type', () => {
    const n = createTicketNumbers(['INC-', 'REQ-']);
    for (const text of ['INC-20311', 'any news on inc 20311?', 'inc20311 please'])
      expect(n.find(text)).toBe('INC-20311');
    for (const text of ['error 809', 'since 14:00', 'INC 5', 'zinc-20', '#1234']) expect(n.find(text)).toBeNull();
    expect(n.readComment('req 10442 - the manager approved it')).toEqual({
      id: 'REQ-10442',
      body: 'the manager approved it',
    });
    expect(n.readComment('INC-20311: short')).toBeNull();
    expect(n.isSelection('INC-20311 · Laptop slow')).toBe(true);
    expect(n.isSelection('VPN · error 809')).toBe(false);
  });

  it('a question about the ticket is not information for it', () => {
    const n = createTicketNumbers(['INC-']);
    for (const body of [
      'is there any news about this?',
      'any update on this',
      "what's the status of it",
      'when will this be fixed',
      'Any news? When will it be fixed?',
    ])
      expect(n.readComment(`INC-20311: ${body}`)).toBeNull();
    for (const body of [
      'now it also freezes when I open Excel',
      'is still freezing after the restart',
      'when I open Excel it freezes',
      'the page http://intranet/?id=3 fails too',
      'Excel freezes too. Can someone look at it today?',
    ])
      expect(n.readComment(`INC-20311: ${body}`)).toEqual({ id: 'INC-20311', body });
  });

  it('project keys (SD-42) and numbers without a hyphen (INC0012345)', () => {
    expect(createTicketNumbers(['SD-']).find('what about sd-42?')).toBe('SD-42');
    expect(createTicketNumbers(['INC']).find('what about inc0012345?')).toBe('INC0012345');
  });

  it('digits only: needs the # or the word ticket inside a sentence', () => {
    const n = createTicketNumbers(['#']);
    expect(n.find('what about #1234?')).toBe('1234');
    expect(n.find('error 809 since 14:00')).toBeNull();
    for (const text of ['any news on ticket 1234?', 'Ticket number 1234 please', 'o chamado 1234 parou'])
      expect(n.find(text)).toBe('1234');
    for (const text of ['I opened a ticket 2 days ago', 'ticket 14:00', 'ticket 1 of 3', 'since ticket 10-12'])
      expect(n.find(text)).toBeNull();
    expect(n.findAll('#12, ticket 34 and #12')).toEqual(['12', '34', '12']);
    expect(n.readComment('14:00 is when the meeting starts')).toBeNull();
    expect(n.isSelection('1234 · Laptop slow')).toBe(true);
    expect(n.normalize('#1234')).toBe('1234');
    expect(n.written('1234')).toBe('#1234');
    expect(n.example).toBe('#20311');
  });

  it('refuses a prefix that is not a prefix', () => {
    for (const p of ['', '.*', 'INC(', '--']) expect(() => createTicketNumbers([p])).toThrow();
  });
});

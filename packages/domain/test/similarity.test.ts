import { describe, expect, it } from 'vitest';
import { normalizeText, textSimilarity, tokenize } from '../src';

describe('similarity', () => {
  it('normalizes accents and punctuation', () => {
    expect(normalizeText("VPN won't connect at the São Paulo café! Error 809.")).toBe(
      'vpn won t connect at the sao paulo cafe error 809',
    );
  });

  it('drops stopwords and keeps numbers', () => {
    expect(tokenize('My laptop is not connecting to the VPN, error 809')).toEqual([
      'laptop',
      'connect',
      'vpn',
      'error',
      '809',
    ]);
  });

  it('matches the employee message to a ticket about the same problem', () => {
    const score = textSimilarity(
      'the vpn still shows error 809',
      "VPN won't connect on my laptop — error 809. Since yesterday the laptop has not connected to the VPN.",
    );
    expect(score).toBeGreaterThanOrEqual(0.6);
  });

  it('separates different problems', () => {
    const score = textSimilarity("the printer on my floor won't print", "VPN won't connect on my laptop — error 809");
    expect(score).toBe(0);
  });

  it('empty texts score zero', () => {
    expect(textSimilarity('', 'vpn')).toBe(0);
  });
});

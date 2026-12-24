import { describe } from 'vitest';
import { playCases } from './eval-playbook';

describe('eval cases, held-out set', () => playCases('held-out'));

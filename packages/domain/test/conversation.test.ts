import { describe, expect, it } from 'vitest';
import {
  agentCanRespond,
  analystCanWrite,
  employeeCanSend,
  nextRoute,
  transition,
  type ConversationState,
} from '../src';

const agent: ConversationState = { status: 'agent', assignedAnalystId: null };
const waiting: ConversationState = { status: 'waiting_analyst', assignedAnalystId: null };
const withRafael: ConversationState = { status: 'with_analyst', assignedAnalystId: 'rafael' };
const closed: ConversationState = { status: 'closed', assignedAnalystId: null };

describe('conversation state machine', () => {
  it('hands off from the agent to the queue', () => {
    expect(transition(agent, { type: 'transfer', reason: 'overdue', summary: 'x' })).toEqual({
      ok: true,
      next: { status: 'waiting_analyst', assignedAnalystId: null },
    });
  });

  it('does not hand off again what is already with the team', () => {
    expect(transition(waiting, { type: 'transfer', reason: 'employee_request', summary: 'x' })).toMatchObject({
      ok: false,
    });
  });

  it('an analyst takes it from the queue or straight from the agent', () => {
    expect(transition(waiting, { type: 'assume', analystId: 'rafael' })).toMatchObject({ ok: true, next: withRafael });
    expect(transition(agent, { type: 'assume', analystId: 'rafael' })).toMatchObject({ ok: true, next: withRafael });
  });

  it('two analysts cannot take the same conversation', () => {
    expect(transition(withRafael, { type: 'assume', analystId: 'juliana' })).toMatchObject({
      ok: false,
      code: 'not_assigned',
    });
    expect(transition(withRafael, { type: 'assume', analystId: 'rafael' })).toMatchObject({ ok: true });
  });

  it('only the analyst who took it hands it back or closes it', () => {
    expect(transition(withRafael, { type: 'return_to_agent', analystId: 'juliana' })).toMatchObject({ ok: false });
    expect(transition(withRafael, { type: 'return_to_agent', analystId: 'rafael' })).toMatchObject({
      ok: true,
      next: { status: 'agent', assignedAnalystId: null },
    });
    expect(transition(withRafael, { type: 'close', by: 'analyst', analystId: 'juliana' })).toMatchObject({ ok: false });
    expect(transition(withRafael, { type: 'close', by: 'analyst', analystId: 'rafael' })).toMatchObject({ ok: true });
  });

  it('handing back from the queue is also allowed (the analyst decides the agent can handle it)', () => {
    expect(transition(waiting, { type: 'return_to_agent', analystId: 'juliana' })).toMatchObject({ ok: true });
  });

  it('a closed conversation does not change anymore', () => {
    expect(transition(closed, { type: 'assume', analystId: 'rafael' })).toMatchObject({
      ok: false,
      code: 'already_closed',
    });
  });

  it('the agent stays silent outside the "agent" state', () => {
    expect(agentCanRespond('agent')).toBe(true);
    expect(agentCanRespond('waiting_analyst')).toBe(false);
    expect(agentCanRespond('with_analyst')).toBe(false);
  });

  it('30-message limit with the assistant; no limit with an analyst', () => {
    expect(nextRoute('agent', 29)).toBe('agent');
    expect(nextRoute('agent', 30)).toBe('limit_handoff');
    expect(nextRoute('with_analyst', 30)).toBe('team');
    expect(nextRoute('waiting_analyst', 99)).toBe('team');
    expect(employeeCanSend('with_analyst')).toEqual({ ok: true });
    expect(employeeCanSend('closed')).toEqual({ ok: false, reason: 'closed' });
  });

  it('only the analyst who took it writes', () => {
    expect(analystCanWrite(withRafael, 'rafael')).toBe(true);
    expect(analystCanWrite(withRafael, 'juliana')).toBe(false);
    expect(analystCanWrite(waiting, 'rafael')).toBe(false);
  });
});

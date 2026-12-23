import { WORKSPACE_ACTOR_ID } from '@sda/domain';
import type { Article, Employee, Ticket, TicketEventKind, ActorType } from '@sda/domain';

/**
 * Sample data. Dates are relative to the moment of the seed, so that the
 * "overdue" and "resolved 4 days ago" cases stay true whenever you run it.
 */

export const EMPLOYEES: readonly Employee[] = [
  {
    id: 'emp-ana',
    name: 'Ana Souza',
    email: 'ana.souza@example.com',
    department: 'Finance',
    role: 'employee',
    supportGroup: null,
  },
  {
    id: 'emp-bruno',
    name: 'Bruno Tavares',
    email: 'bruno.tavares@example.com',
    department: 'Sales',
    role: 'employee',
    supportGroup: null,
  },
  {
    id: 'emp-carla',
    name: 'Carla Mendes',
    email: 'carla.mendes@example.com',
    department: 'Controlling',
    role: 'employee',
    supportGroup: null,
  },
  {
    id: 'emp-diego',
    name: 'Diego Ramos',
    email: 'diego.ramos@example.com',
    department: 'Marketing',
    role: 'employee',
    supportGroup: null,
  },
  {
    id: 'emp-elisa',
    name: 'Elisa Prado',
    email: 'elisa.prado@example.com',
    department: 'Human Resources',
    role: 'employee',
    supportGroup: null,
  },
  {
    id: 'ana-rafael',
    name: 'Rafael Lima',
    email: 'rafael.lima@example.com',
    department: 'IT · Service desk',
    role: 'analyst',
    supportGroup: 'N2',
  },
  {
    id: 'ana-juliana',
    name: 'Juliana Costa',
    email: 'juliana.costa@example.com',
    department: 'IT · Service desk',
    role: 'analyst',
    supportGroup: 'N1',
  },
  {
    // Service account (not a person): reads tickets for the Google Workspace report.
    id: WORKSPACE_ACTOR_ID,
    name: 'Google Workspace integration',
    email: 'workspace.integration@example.com',
    department: 'IT · Integrations',
    role: 'analyst',
    supportGroup: null,
  },
];

export const ARTICLES: readonly Article[] = [
  {
    id: 'kb-vpn-809',
    title: 'VPN error 809',
    category: 'network_vpn',
    tags: ['vpn', 'error 809', 'remote connection', 'windows 10'],
    body: 'Reinstall the VPN client from the software portal and restart the computer. This applies to Windows 10 only; on Windows 11, open a ticket.',
  },
  {
    id: 'kb-hours',
    title: 'Service desk hours',
    category: 'other',
    tags: ['hours', 'schedule', 'open', 'on-call'],
    body: 'Monday to Friday, 8:00 to 18:00. Critical tickets have 24-hour on-call support.',
  },
  {
    id: 'kb-network-password',
    title: 'Change or unlock your network password',
    category: 'access',
    tags: ['password', 'locked', 'unlock', 'login', 'network'],
    body: 'Use the self-service page at password.example.com: enter your corporate email and confirm the code sent to your registered phone. After 5 wrong attempts the account is locked for 15 minutes and unlocks by itself. The new password applies to email, VPN and Wi-Fi.',
  },
  {
    id: 'kb-sap-password',
    title: 'SAP password locked',
    category: 'access',
    tags: ['sap', 'password', 'locked', 'erp'],
    body: 'The SAP password is separate from the network password. If you see "user locked", open an Access ticket with your SAP username; the systems team unlocks it within 4 business hours.',
  },
  {
    id: 'kb-outlook-mobile',
    title: 'Corporate email on your phone',
    category: 'email',
    tags: ['outlook', 'phone', 'mobile', 'email', 'sync', 'mfa'],
    body: 'Install the Outlook app (iOS or Android), sign in with your corporate email and approve the login in Authenticator. If it stops syncing, remove the account from the app and add it again. Native phone email apps are not supported.',
  },
  {
    id: 'kb-folder-access',
    title: 'Request access to SharePoint folders',
    category: 'access',
    tags: ['sharepoint', 'folder', 'access', 'permission', 'teams'],
    body: "Folder access needs approval from the folder owner. Open an Access request with the folder name, the level (read or edit) and your manager's name. Turnaround: 3 business days after approval.",
  },
  {
    id: 'kb-slow-laptop',
    title: 'Laptop slow after an update',
    category: 'hardware',
    tags: ['laptop', 'slow', 'slowness', 'update', 'windows', 'performance'],
    body: 'Restart the laptop (shut it down and turn it on, not just close the lid), run "IT Diagnostics" from the software portal and check that drive C: has at least 15 GB free. If it is still slow, open a Hardware ticket with the diagnostics result.',
  },
  {
    id: 'kb-install-software',
    title: 'Install software',
    category: 'software',
    tags: ['software', 'install', 'program', 'software portal', 'license'],
    body: 'Approved programs are in the software portal (software.example.com) and install by themselves. For a program that is not listed, open a Software request with its name, version and business reason; paid programs need manager approval.',
  },
  {
    id: 'kb-wifi',
    title: 'Office Wi-Fi',
    category: 'network_vpn',
    tags: ['wifi', 'wi-fi', 'internet', 'network', 'guest'],
    body: 'Employees use the Corp-WiFi network with their network login and password. Guests use Guest-WiFi; the daily password is at the front desk. If Corp-WiFi does not show up, turn the laptop Wi-Fi off and on again.',
  },
];

// ─── Tickets ─────────────────────────────────────────────────────────────────

interface SeedEvent {
  readonly kind: TicketEventKind;
  readonly actorType: ActorType;
  readonly actorId: string | null;
  readonly body: string | null;
  /** Moment relative to the seed. */
  readonly at: RelativeTime;
}

/** Days ago + local time (São Paulo). */
export interface RelativeTime {
  readonly daysAgo: number;
  readonly hour: number;
  readonly minute?: number;
}

export interface SeedTicket {
  readonly ticket: Omit<Ticket, 'createdAt' | 'updatedAt' | 'slaReferenceAt' | 'resolvedAt'>;
  readonly createdAt: RelativeTime;
  readonly slaReferenceAt: RelativeTime;
  readonly resolvedAt: RelativeTime | null;
  readonly events: readonly SeedEvent[];
}

const t = (daysAgo: number, hour: number, minute = 0): RelativeTime => ({ daysAgo, hour, minute });

export const TICKETS: readonly SeedTicket[] = [
  // ── Ana Souza: overdue, closed and reopenable cases ──
  {
    ticket: {
      id: 'INC-20311',
      type: 'INC',
      category: 'hardware',
      title: 'Laptop slow after Windows update',
      description:
        'Slow overall since the Windows update. Restarting and running the diagnostics from the help center did not fix it.',
      priority: 'medium',
      priorityReason: 'It gets in the way of work without stopping everything.',
      impact: 'individual',
      status: 'awaiting_analyst',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: null,
      source: 'portal',
    },
    createdAt: t(8, 14, 20),
    slaReferenceAt: t(6, 11, 0), // no reply for 6 days: overdue (3-business-day deadline)
    resolvedAt: null,
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(8, 14, 20) },
      {
        kind: 'comment',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Can you run IT Diagnostics and send me the result?',
        at: t(7, 9, 30),
      },
      {
        kind: 'comment',
        actorType: 'employee',
        actorId: 'emp-ana',
        body: 'I ran the diagnostics: 40 GB free on disk and no errors. It is still slow.',
        at: t(6, 11, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'INC-20298',
      type: 'INC',
      category: 'access',
      title: 'Access to the Finance folder on SharePoint',
      description: 'I lost edit access to the "Finance / 2026 Closing" folder after the SharePoint migration.',
      priority: 'medium',
      priorityReason: 'It gets in the way, but there is a workaround.',
      impact: 'individual',
      status: 'in_progress',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(3, 10, 5),
    slaReferenceAt: t(0, 9, 0),
    resolvedAt: null,
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(3, 10, 5) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'I asked the folder owner for approval.',
        at: t(0, 9, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'REQ-10442',
      type: 'REQ',
      category: 'hardware',
      title: 'Second monitor for home office',
      description: 'I would like a second monitor for my home office. Approved by my manager (Marcos Lima).',
      priority: 'low',
      priorityReason: 'Request with no urgency.',
      impact: 'individual',
      status: 'approved',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: null,
      source: 'portal',
    },
    createdAt: t(9, 16, 0),
    slaReferenceAt: t(2, 15, 0),
    resolvedAt: null,
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(9, 16, 0) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Approved. The carrier will deliver it within 5 business days.',
        at: t(2, 15, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'INC-20150',
      type: 'INC',
      category: 'access',
      title: 'SAP password locked',
      description: 'SAP shows "user locked" when I sign in.',
      priority: 'medium',
      priorityReason: 'It gets in the way, but there is a workaround.',
      impact: 'individual',
      status: 'resolved',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(5, 9, 10),
    slaReferenceAt: t(4, 11, 0),
    resolvedAt: t(4, 11, 0), // resolved 4 days ago: can be reopened
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(5, 9, 10) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'User unlocked and temporary password sent by email.',
        at: t(4, 11, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'INC-19877',
      type: 'INC',
      category: 'email',
      title: 'Outlook does not sync on my phone',
      description: 'Outlook on my phone stopped receiving emails.',
      priority: 'medium',
      priorityReason: 'It gets in the way, but there is a workaround.',
      impact: 'individual',
      status: 'resolved',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(56, 10, 0),
    slaReferenceAt: t(55, 14, 0),
    resolvedAt: t(55, 14, 0), // outside the 7-day window
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(56, 10, 0) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Account removed and added again in the app.',
        at: t(55, 14, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'INC-19410',
      type: 'INC',
      category: 'access',
      title: 'Network password change',
      description: 'My network password expired and the self-service page does not send the code.',
      priority: 'high',
      priorityReason: 'It stops you from working and there is no workaround.',
      impact: 'individual',
      status: 'closed',
      requesterId: 'emp-ana',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(108, 8, 40),
    slaReferenceAt: t(108, 10, 0),
    resolvedAt: t(108, 10, 0),
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-ana', body: null, at: t(108, 8, 40) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Phone number updated on file; password changed.',
        at: t(108, 10, 0),
      },
    ],
  },

  // ── Other employees (they make sure privacy is really tested) ──
  {
    ticket: {
      id: 'INC-20330',
      type: 'INC',
      category: 'network_vpn',
      title: "VPN won't connect — error 809",
      description:
        'Since this morning the VPN has not connected on my laptop (Windows 11), error 809. I need it for a client visit.',
      priority: 'high',
      priorityReason: 'It stops you from working and there is no workaround.',
      impact: 'individual',
      status: 'awaiting_analyst',
      requesterId: 'emp-bruno',
      assignedGroup: 'N1',
      assigneeId: null,
      source: 'agent',
    },
    createdAt: t(0, 8, 15),
    slaReferenceAt: t(0, 8, 15),
    resolvedAt: null,
    events: [{ kind: 'created', actorType: 'agent', actorId: 'emp-bruno', body: null, at: t(0, 8, 15) }],
  },
  {
    ticket: {
      id: 'REQ-10460',
      type: 'REQ',
      category: 'access',
      title: 'Access to the SAP FI module',
      description: "I need access to the SAP FI module for today's closing. Manager: Paulo Reis.",
      priority: 'high',
      priorityReason: 'A commitment today depends on the fix.',
      impact: 'individual',
      status: 'awaiting_analyst',
      requesterId: 'emp-carla',
      assignedGroup: 'N1',
      assigneeId: null,
      source: 'agent',
    },
    createdAt: t(0, 9, 30),
    slaReferenceAt: t(0, 9, 30),
    resolvedAt: null,
    events: [{ kind: 'created', actorType: 'agent', actorId: 'emp-carla', body: null, at: t(0, 9, 30) }],
  },
  {
    ticket: {
      id: 'INC-20325',
      type: 'INC',
      category: 'email',
      title: 'Outlook does not open PDF attachments',
      description: 'Clicking PDF attachments in Outlook on my laptop shows "application not found".',
      priority: 'medium',
      priorityReason: 'It gets in the way, but there is a workaround.',
      impact: 'individual',
      status: 'awaiting_user',
      requesterId: 'emp-diego',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(4, 13, 0),
    slaReferenceAt: t(2, 10, 0),
    resolvedAt: null,
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-diego', body: null, at: t(4, 13, 0) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Which version of Windows is it? Can you send a screenshot of the error?',
        at: t(2, 10, 0),
      },
    ],
  },
  {
    ticket: {
      id: 'INC-20301',
      type: 'INC',
      category: 'hardware',
      title: 'HR printer does not print',
      description: 'The printer on the 3rd floor (HR) accepts jobs but does not print.',
      priority: 'high',
      priorityReason: 'It stops more than one person from working.',
      impact: 'team',
      status: 'resolved',
      requesterId: 'emp-elisa',
      assignedGroup: 'N1',
      assigneeId: 'ana-juliana',
      source: 'portal',
    },
    createdAt: t(3, 9, 0),
    slaReferenceAt: t(2, 11, 0),
    resolvedAt: t(2, 11, 0),
    events: [
      { kind: 'created', actorType: 'employee', actorId: 'emp-elisa', body: null, at: t(3, 9, 0) },
      {
        kind: 'status_changed',
        actorType: 'analyst',
        actorId: 'ana-juliana',
        body: 'Print queue cleared and driver reinstalled.',
        at: t(2, 11, 0),
      },
    ],
  },
];

/** Next numbers: the first ticket created will be INC-20517 / REQ-10461. */
export const SEQUENCES = { INC: 20516, REQ: 10460 } as const;

export type Tool = {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  available: boolean;
  sortOrder: number;
};

export type Workspace = {
  eyebrow: string;
  heading: string;
  subtitle: string;
  bannerTag: string;
  bannerHeading: string;
  bannerBody: string;
  noteTitle: string;
  noteBody: string;
  appVersion: string;
};

export type Announcement = {
  id: string;
  kind: string;
  tag: string;
  title: string;
  subject: string;
  detail: string;
};

export type Health = {
  ok: boolean;
  engine: 'postgresql';
  connection: 'server';
};

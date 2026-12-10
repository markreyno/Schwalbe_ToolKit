create table workspace (
  id integer primary key check (id = 1),
  eyebrow text not null,
  heading text not null,
  subtitle text not null,
  banner_tag text not null,
  banner_heading text not null,
  banner_body text not null,
  note_title text not null,
  note_body text not null,
  app_version text not null
);

create table tools (
  id text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  name text not null,
  description text not null,
  icon text not null,
  category text not null,
  available boolean not null default true,
  sort_order integer not null
);

create table announcements (
  id text primary key,
  kind text not null,
  tag text not null,
  title text not null,
  subject text not null,
  detail text not null,
  created_at timestamptz not null default now(),
  dismissed_at timestamptz
);

create unique index announcements_one_active_demo
  on announcements (kind)
  where dismissed_at is null;

insert into workspace (
  id, eyebrow, heading, subtitle, banner_tag, banner_heading, banner_body, note_title, note_body, app_version
) values (
  1,
  'YOUR WORKDAY, SIMPLIFIED',
  'A place for every tool.',
  'Small tools. Less friction. More room to get things done.',
  'BUILT FOR THE EVERYDAY',
  'Good work starts' || chr(10) || 'with the right tools.',
  'Your everyday utilities, together in one workspace.',
  'A toolkit that grows with you.',
  'More tools will live here as your workflow evolves.',
  '1.7.9'
);

insert into tools (id, name, description, icon, category, available, sort_order) values
  ('library', 'Library', 'Searchable in-app guides for every tool, phone setup, and troubleshooting.', 'BookOpen', 'Help', true, 1),
  ('connect-pwa', 'Connect PWA', 'QR code to a phone hub linking Freight Pictures and PalletVision.', 'Smartphone', 'Phone access', true, 2),
  ('freight-pictures', 'Freight Pictures', 'Collect one picture per pallet from your phone over the local network.', 'Camera', 'Shipping & warehouse', true, 3),
  ('palletvision-collector', 'PalletVision Data Collector', 'Collect training data: record pallet videos and enter measured dimensions.', 'Video', 'Data collection', true, 4),
  ('uline-raffle', 'Uline Raffle', 'Keep your list of names and pick a winner at random.', 'Shuffle', 'Everyday essentials', true, 5),
  ('counter', 'Counter', 'Keep a tally with a single tap. A fresh start, every time.', 'Tally5', 'Everyday essentials', true, 6),
  ('pallet-label-printer', 'Pallet Label Printer', 'Create clear, consistent labels for your next shipment.', 'Printer', 'Shipping & warehouse', true, 7),
  ('picker-water', 'Picker Water Scheduler', 'Keep picker watering dates visible and on schedule.', 'Forklift', 'Shipping & warehouse', true, 8);

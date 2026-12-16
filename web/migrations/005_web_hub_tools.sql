-- Browser hub only surfaces a short list of tools. Desktop keeps the full registry.
alter table tools add column if not exists web_visible boolean not null default false;

update tools set web_visible = false;

update tools
set web_visible = true
where id in ('library', 'connect-pwa', 'inventory');

-- Connect PWA is part of the employee browser hub, not admin-only.
update tools
set audience = 'employee'
where id = 'connect-pwa';

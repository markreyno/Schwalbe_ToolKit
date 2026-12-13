alter table tools add column audience text not null default 'employee';

alter table tools add constraint tools_audience_check check (audience in ('employee', 'admin'));

update tools set audience = 'admin' where id in ('connect-pwa', 'palletvision-collector');

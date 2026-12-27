-- Apply after 001-link-assignment.sql.
alter table public.links
  add column if not exists activity_history jsonb not null default '[]'::jsonb;

create or replace function public.record_link_activity()
returns trigger
language plpgsql
as $$
declare
  field_name text;
  changes jsonb := '{}'::jsonb;
  before_row jsonb;
  after_row jsonb := to_jsonb(new);
begin
  if tg_op = 'INSERT' then
    new.activity_history := jsonb_build_array(jsonb_build_object(
      'at', now(), 'by', coalesce(new.added_by, new.updated_by),
      'event', 'created', 'changes', '{}'::jsonb
    ));
    return new;
  end if;

  before_row := to_jsonb(old);
  foreach field_name in array array['url', 'description', 'status', 'assigned_to', 'added_by', 'deleted_at']
  loop
    if before_row -> field_name is distinct from after_row -> field_name then
      changes := changes || jsonb_build_object(field_name, jsonb_build_object(
        'from', before_row -> field_name, 'to', after_row -> field_name
      ));
    end if;
  end loop;
  new.activity_history := coalesce(old.activity_history, '[]'::jsonb);
  if changes <> '{}'::jsonb then
    new.activity_history := new.activity_history || jsonb_build_array(jsonb_build_object(
      'at', now(), 'by', new.updated_by, 'event', 'updated', 'changes', changes
    ));
  end if;
  return new;
end;
$$;

create or replace trigger link_activity_history
before insert or update on public.links
for each row execute function public.record_link_activity();

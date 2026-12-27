-- Link assignment for the shared link list.
alter table public.links add column if not exists assigned_to text;

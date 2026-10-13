-- =============================================================================
-- Lobby expiry — abandoned rooms must not linger.
--
-- The problem this fixes, reported from real play: create a room, close
-- Telegram, and the room stays "open" forever. Nobody can join it, nobody is in
-- it, and because `getActiveLobbyForPlayer` still sees the membership the
-- player is locked out of creating a new room (409 already_in_lobby).
--
-- There was no cron, no sweeper and no TTL — `enforcePhaseDeadline` returns
-- immediately for anything that is not `status = 'playing'`, so a waiting room
-- was structurally unreachable by the only watchdog in the codebase.
--
-- `mc_expire_lobbies()` closes every stale room in one call. The API invokes it
-- on lobby reads (throttled to once every 30 s per process).
--
--   * waiting  -> nobody has been seen for `mc_lobby_idle_seconds()` (60 s)
--   * waiting  -> created more than `mc_lobby_lifetime_seconds()` ago (10 min)
--                 and no match was ever started
--   * playing  -> nobody has been seen for the idle window, so the table can
--                 never advance (phase deadlines aside, nobody is coming back)
--
-- It also closes the `mc_games` row through `cancel_game`, which previously had
-- no call sites and left cancelled matches stuck at `status = 'active'` forever.
-- =============================================================================

-- seconds without a single connected player before a room is considered dead
create or replace function public.mc_lobby_idle_seconds()
returns integer language sql immutable as $$ select 60; $$;

-- how long a room may wait for players before it closes itself
create or replace function public.mc_lobby_lifetime_seconds()
returns integer language sql immutable as $$ select 600; $$;

create or replace function public.mc_lobby_expire_after()
returns integer language sql immutable as $$ select 60; $$;

-- -----------------------------------------------------------------------------
-- presence of a room: how recently was any of its players actually seen?
-- -----------------------------------------------------------------------------
create or replace function public.mc_lobby_last_seen(p_lobby_id uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(p.last_seen_at)
    from public.mc_lobby_members m
    join public.mc_players p on p.id = m.player_id
   where m.lobby_id = p_lobby_id and m.left_at is null;
$$;

-- -----------------------------------------------------------------------------
-- mc_expire_lobbies: close stale rooms. Returns the ids it closed.
-- -----------------------------------------------------------------------------
create or replace function public.mc_expire_lobbies()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row record;
  v_game_id uuid;
  v_closed jsonb := '[]'::jsonb;
  v_idle     interval := make_interval(secs => public.mc_lobby_idle_seconds());
  v_lifetime interval := make_interval(secs => public.mc_lobby_lifetime_seconds());
begin
  for v_row in
    select l.id, l.status, l.created_at, l.started_at
      from public.mc_lobbies l
     where l.status in ('waiting', 'starting', 'playing')
  loop
    -- a room nobody is sitting in is dead immediately
    if not exists (
      select 1 from public.mc_lobby_members m
       where m.lobby_id = v_row.id and m.left_at is null
    ) then
      v_game_id := (select g.id from public.mc_games g where g.lobby_id = v_row.id);
      if v_game_id is not null then
        perform public.cancel_game(v_game_id);
      else
        update public.mc_lobbies
           set status = 'cancelled', phase = 'finished', version = version + 1,
               finished_at = now(), state = '{}'::jsonb
         where id = v_row.id;
      end if;
      v_closed := v_closed || jsonb_build_object('lobby_id', v_row.id, 'reason', 'empty');
      continue;
    end if;

    -- everyone who is left has been gone for longer than the idle window
    if public.mc_lobby_last_seen(v_row.id) < now() - v_idle then
      v_game_id := (select g.id from public.mc_games g where g.lobby_id = v_row.id);
      if v_game_id is not null then
        perform public.cancel_game(v_game_id);
      else
        update public.mc_lobbies
           set status = 'cancelled', phase = 'finished', version = version + 1,
               finished_at = now(), state = '{}'::jsonb
         where id = v_row.id;
      end if;
      v_closed := v_closed || jsonb_build_object('lobby_id', v_row.id, 'reason', 'idle');
      continue;
    end if;

    -- a room that waited long enough for players and never started
    if v_row.status in ('waiting', 'starting')
       and v_row.started_at is null
       and v_row.created_at < now() - v_lifetime then
      update public.mc_lobbies
         set status = 'cancelled', phase = 'finished', version = version + 1,
             finished_at = now(), state = '{}'::jsonb
       where id = v_row.id;
      v_closed := v_closed || jsonb_build_object('lobby_id', v_row.id, 'reason', 'expired');
    end if;
  end loop;

  return v_closed;
end;
$$;

grant execute on function public.mc_lobby_idle_seconds() to service_role;
grant execute on function public.mc_lobby_lifetime_seconds() to service_role;
grant execute on function public.mc_lobby_expire_after() to service_role;
grant execute on function public.mc_lobby_last_seen(uuid) to service_role;
grant execute on function public.mc_expire_lobbies() to service_role;
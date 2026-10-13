-- =============================================================================
-- Rating model v2 — a real Elo, side-aware, and a survival flag that works.
--
-- Three defects in the original `finish_game`:
--
--   1. `v_expected` was a hard-coded 0.5 for both sides, so the rating was not
--      Elo at all — it reduced to `1000 + 24 * (wins - losses)` for the first
--      ten games and never converged on anything.
--   2. Mafia and town were scored identically even though mafia wins far less
--      often. A mafia win was worth exactly the same as a routine town win.
--   3. K = 48 for newcomers meant a single game moved the rating 24 points, and
--      the leaderboard accepted any player with one game, so a 1-game 1024
--      outranked a 500-game veteran.
--
-- Now:
--   * `expected` is the *observed* win rate of the player's own side, so a
--     mafia win is worth much more than a town win.
--   * K = 24 / 20 / 16 (see `mc_rating_k`), a gentle decay.
--   * `survived` is read from the live lobby seats. `mc_game_players.is_alive`
--     was only ever set by its column default, so every player survived every
--     game and the survival rate was structurally 100%.
--   * the leaderboard needs `mc_ranked_min_games()` games before it ranks you.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- side win rates, as a helper so both the rating and the UI agree on them
-- -----------------------------------------------------------------------------
create or replace function public.mc_side_win_rates()
returns table (mafia_rate numeric, town_rate numeric)
language sql stable security definer set search_path = public as $$
  select
    -- mafia historically wins the least; the clamps stop a 1-game sample from
    -- turning a side into a guaranteed win or loss
    greatest(0.25, least(0.75, case
      when count(*) filter (where gp.role = 'mafia') = 0 then 0.35
      else (count(*) filter (where gp.role = 'mafia' and gp.won))::numeric
           / count(*) filter (where gp.role = 'mafia')
    end)) as mafia_rate,
    greatest(0.25, least(0.75, case
      when count(*) filter (where gp.role <> 'mafia') = 0 then 0.65
      else (count(*) filter (where gp.role <> 'mafia' and gp.won))::numeric
           / count(*) filter (where gp.role <> 'mafia')
    end)) as town_rate
  from public.mc_game_players gp
  join public.mc_games g on g.id = gp.game_id
 where g.status = 'completed';
$$;

-- -----------------------------------------------------------------------------
-- K-factor: high while a player is finding their level, calming down once they
-- are established. Monotonically decreasing, so grinding one game can never pay
-- more than playing consistently.
-- -----------------------------------------------------------------------------
create or replace function public.mc_rating_k(p_games_played integer)
returns numeric language sql immutable as $$
  select case when p_games_played < 10 then 24
              when p_games_played < 30 then 20
              else 16 end;
$$;

-- games required before a player appears on the leaderboard
create or replace function public.mc_ranked_min_games()
returns integer language sql immutable as $$ select 5; $$;

-- -----------------------------------------------------------------------------
-- finish_game
-- -----------------------------------------------------------------------------
create or replace function public.finish_game(
  p_game_id uuid,
  p_winner text,
  p_rounds integer default 0
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_game public.mc_games;
  v_row record;
  v_survived boolean;
  v_expected numeric(10, 4);
  v_actual   numeric(10, 4);
  v_delta   numeric(8, 2);
  v_k        numeric(6, 4);
  v_new_rating numeric(10, 2);
  v_was_mafia boolean;
  v_mafia_rate numeric(10, 4);
  v_town_rate  numeric(10, 4);
  v_changes jsonb := '[]'::jsonb;
begin
  select * into v_game from public.mc_games where id = p_game_id for update;
  if not found then raise exception 'game_not_found' using errcode = 'P0002'; end if;

  if v_game.status <> 'active' then
    return jsonb_build_object('already_finished', true, 'rating_changes', '[]'::jsonb);
  end if;

  update public.mc_games
     set status = 'completed', winner = p_winner,
         rounds_played = p_rounds, finished_at = now()
   where id = p_game_id;

  update public.mc_lobbies
     set status = 'completed', phase = 'finished', winner = p_winner,
         finished_at = now(), version = version + 1, state = '{}'::jsonb
   where id = v_game.lobby_id;

  select mafia_rate, town_rate into v_mafia_rate, v_town_rate
    from public.mc_side_win_rates();

  for v_row in
    select gp.id, gp.player_id, gp.role, p.rating, p.games_played
      from public.mc_game_players gp
      join public.mc_players p on p.id = gp.player_id
     where gp.game_id = p_game_id
  loop
    v_was_mafia := v_row.role = 'mafia';

    -- the live seat is the only trustworthy record of who survived; the row in
    -- mc_game_players keeps its column default of true
    select exists (
      select 1 from public.mc_lobby_members m
       where m.lobby_id = v_game.lobby_id
         and m.player_id = v_row.player_id
         and m.is_alive
    ) into v_survived;

    if v_was_mafia then
      v_expected := v_mafia_rate;
      v_actual := case when p_winner = 'mafia' then 1 else 0 end;
    else
      v_expected := v_town_rate;
      v_actual := case when p_winner = 'town' then 1 else 0 end;
    end if;

    v_k := public.mc_rating_k(v_row.games_played);
    v_delta := round((v_actual - v_expected) * v_k, 2);
    v_new_rating := greatest(100, v_row.rating + v_delta);

    update public.mc_game_players
       set won = (v_actual = 1), survived = v_survived,
           rating_delta = v_delta, rating_after = v_new_rating
     where id = v_row.id;

    update public.mc_players
       set games_played = games_played + 1,
           games_won    = games_won + case when v_actual = 1 then 1 else 0 end,
           games_lost   = games_lost + case when v_actual = 1 then 0 else 1 end,
           mafia_games  = mafia_games + case when v_was_mafia then 1 else 0 end,
           mafia_wins   = mafia_wins  + case when v_was_mafia and v_actual = 1 then 1 else 0 end,
           town_games   = town_games + case when not v_was_mafia then 1 else 0 end,
           town_wins    = town_wins  + case when not v_was_mafia and v_actual = 1 then 1 else 0 end,
           rating       = v_new_rating,
           peak_rating  = greatest(peak_rating, v_new_rating)
     where id = v_row.player_id;

    v_changes := v_changes || jsonb_build_object(
      'player_id', v_row.player_id, 'delta', v_delta, 'rating', v_new_rating,
      'won', (v_actual = 1), 'survived', v_survived);
  end loop;

  return jsonb_build_object('already_finished', false, 'rating_changes', v_changes);
end;
$$;

-- -----------------------------------------------------------------------------
-- leaderboard: a minimum sample keeps one lucky game off the podium.
-- -----------------------------------------------------------------------------
create or replace function public.leaderboard(p_limit integer default 50, p_offset integer default 0)
returns table (
  rank bigint, id uuid, username text, display_name text, photo_url text,
  rating numeric, games_played integer, games_won integer,
  mafia_wins integer, town_wins integer
)
language sql stable security definer set search_path = public as $$
  select
    row_number() over (
      order by p.rating desc, p.games_won desc, p.games_played asc, p.id asc
    ) as "rank",
    p.id, p.username, p.display_name, p.photo_url, p.rating,
    p.games_played, p.games_won, p.mafia_wins, p.town_wins
  from public.mc_players p
  where p.games_played >= public.mc_ranked_min_games()
  order by p.rating desc, p.games_won desc, p.games_played asc, p.id asc
  limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset);
$$;

create or replace function public.leaderboard_rank(p_player_id uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select case
           when (select games_played from public.mc_players where id = p_player_id)
                < public.mc_ranked_min_games() then 0
           else count(*) + 1
         end
  from public.mc_players p
  where p.games_played >= public.mc_ranked_min_games()
    and (p.rating, p.games_won, -p.games_played, p.id) > (
      select q.rating, q.games_won, -q.games_played, q.id
        from public.mc_players q where q.id = p_player_id
    );
$$;

-- the project is deny-by-default: the server (service_role) is the only caller
grant execute on function public.mc_side_win_rates() to service_role;
grant execute on function public.mc_rating_k(integer) to service_role;
grant execute on function public.mc_ranked_min_games() to service_role;
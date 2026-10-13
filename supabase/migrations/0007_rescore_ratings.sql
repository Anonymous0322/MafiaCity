-- =============================================================================
-- Re-score existing results under the v2 rating model.
--
-- Matches finished under the old model carry a delta the new model would never
-- award (a single win used to be +24). Leaving them would put a number on the
-- leaderboard that the current arithmetic cannot produce, so every completed
-- match is replayed from a 1000 start using `mc_rating_k` and the observed side
-- win rates, and both the player totals and the per-match rows are rewritten.
--
-- The side win rates are sampled once, at the moment this runs, rather than
-- recomputed per historical moment — a deliberate approximation, documented
-- here, because the rates are derived from the very history being replayed.
-- =============================================================================

do $$
declare
  v_mafia_rate numeric(10, 4);
  v_town_rate  numeric(10, 4);
  v_player record;
  v_game record;
  v_rating numeric(10, 2);
  v_peak   numeric(10, 2);
  v_played integer;
  v_delta  numeric(8, 2);
  v_new    numeric(10, 2);
  v_actual numeric(10, 4);
  v_won    integer := 0;
  v_lost   integer := 0;
  v_mafia_games integer := 0;
  v_mafia_wins  integer := 0;
  v_town_games  integer := 0;
  v_town_wins   integer := 0;
begin
  select mafia_rate, town_rate into v_mafia_rate, v_town_rate
    from public.mc_side_win_rates();

  for v_player in select id from public.mc_players loop
    v_rating := 1000;
    v_peak   := 1000;
    v_played := 0;
    v_won    := 0;
    v_lost   := 0;
    v_mafia_games := 0;
    v_mafia_wins  := 0;
    v_town_games  := 0;
    v_town_wins   := 0;

    for v_game in
      select gp.id, gp.role, gp.survived, g.winner, g.finished_at
        from public.mc_game_players gp
        join public.mc_games g on g.id = gp.game_id
       where gp.player_id = v_player.id
         and g.status = 'completed'
       order by g.finished_at asc, gp.id asc
    loop
      if v_game.role = 'mafia' then
        v_mafia_games := v_mafia_games + 1;
        v_actual := case when v_game.winner = 'mafia' then 1 else 0 end;
        if v_actual = 1 then v_mafia_wins := v_mafia_wins + 1; end if;
      else
        v_town_games := v_town_games + 1;
        v_actual := case when v_game.winner = 'town' then 1 else 0 end;
        if v_actual = 1 then v_town_wins := v_town_wins + 1; end if;
      end if;

      v_delta := round(
        (v_actual - case when v_game.role = 'mafia' then v_mafia_rate else v_town_rate end)
        * public.mc_rating_k(v_played), 2);
      v_new := greatest(100, v_rating + v_delta);
      v_peak := greatest(v_peak, v_new);

      update public.mc_game_players
         set won = (v_actual = 1),
             rating_delta = v_delta,
             rating_after = v_new
       where id = v_game.id;

      v_rating := v_new;
      v_played := v_played + 1;
      if v_actual = 1 then v_won := v_won + 1; else v_lost := v_lost + 1; end if;
    end loop;

    update public.mc_players
       set rating = v_rating,
           peak_rating = v_peak,
           games_played = v_played,
           games_won = v_won,
           games_lost = v_lost,
           mafia_games = v_mafia_games,
           mafia_wins = v_mafia_wins,
           town_games = v_town_games,
           town_wins = v_town_wins
     where id = v_player.id;
  end loop;
end;
$$;
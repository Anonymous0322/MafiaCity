-- =============================================================================
-- Correct the K-factor curve to 24 / 20 / 16.
--
-- 0004 shipped 16 / 24 / 16, which made the multiplier *rise* after the first
-- ten games. That is backwards for two reasons: a veteran then earned more per
-- win than a newcomer, and it broke the "grinding pays less than consistency"
-- property the rating is supposed to have (a game-500 win and a game-0 win were
-- worth the same). Migrations are immutable once applied, so the correction
-- lands here instead of editing 0004.
-- =============================================================================

create or replace function public.mc_rating_k(p_games_played integer)
returns numeric language sql immutable as $$
  select case when p_games_played < 10 then 24
              when p_games_played < 30 then 20
              else 16 end;
$$;

grant execute on function public.mc_rating_k(integer) to service_role;
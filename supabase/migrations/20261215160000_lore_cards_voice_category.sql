-- Allow 'voice' category for character voice cards in lore_cards.
alter table public.lore_cards
  drop constraint if exists lore_cards_category_check;

alter table public.lore_cards
  add constraint lore_cards_category_check
  check (category in ('character', 'item', 'location', 'rule', 'voice'));

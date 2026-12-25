-- BARKOT CAFE schema (Neon Postgres). Idempotent: safe to run on every deploy.
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sections (
  id serial PRIMARY KEY, slug text NOT NULL UNIQUE,
  name_om text NOT NULL DEFAULT '', name_am text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '',
  sort integer NOT NULL DEFAULT 0, visible boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS items (
  id serial PRIMARY KEY, section_id integer NOT NULL REFERENCES sections(id),
  name_om text NOT NULL DEFAULT '', name_am text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '',
  description_en text NOT NULL DEFAULT '', price integer NOT NULL CHECK (price >= 0 AND price <= 1000000),
  photo_default text NOT NULL DEFAULT '', upload text NOT NULL DEFAULT '', photo_removed boolean NOT NULL DEFAULT false,
  available boolean NOT NULL DEFAULT true, sort integer NOT NULL DEFAULT 0, price_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS items_section_idx ON items(section_id, sort);
CREATE TABLE IF NOT EXISTS uploads (name text PRIMARY KEY, content_type text NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS cashiers (
  id serial PRIMARY KEY, name text NOT NULL, pin_hash text NOT NULL, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS cashiers_name_uq ON cashiers(lower(name));
CREATE TABLE IF NOT EXISTS waiters (id serial PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS orders (
  id serial PRIMARY KEY, table_label text NOT NULL, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')),
  waiter_id integer, waiter_name text NOT NULL DEFAULT '',
  opened_by text NOT NULL DEFAULT '', opened_at timestamptz NOT NULL DEFAULT now(),
  discount integer NOT NULL DEFAULT 0, discount_reason text NOT NULL DEFAULT '',
  receipt_no integer UNIQUE, receipt_text text NOT NULL DEFAULT '',
  subtotal integer, service_pct numeric(5,2), vat_pct numeric(5,2), service integer, vat integer, total integer,
  method text NOT NULL DEFAULT '', tendered integer, change_given integer,
  paid_at timestamptz, paid_by text NOT NULL DEFAULT '', cashier_id integer, cancel_reason text NOT NULL DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS orders_one_open_per_table ON orders(table_label) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS orders_paid_at_idx ON orders(paid_at);
CREATE TABLE IF NOT EXISTS order_lines (
  id serial PRIMARY KEY, order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE, item_id integer,
  name_om text NOT NULL DEFAULT '', name_am text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '',
  section_id integer, section_en text NOT NULL DEFAULT '',
  unit_price integer NOT NULL, qty integer NOT NULL CHECK (qty > 0 AND qty <= 99), note text NOT NULL DEFAULT '',
  voided boolean NOT NULL DEFAULT false, void_reason text NOT NULL DEFAULT '', voided_by text NOT NULL DEFAULT '', voided_at timestamptz,
  created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS order_lines_order_idx ON order_lines(order_id);
CREATE TABLE IF NOT EXISTS audit (
  id bigserial PRIMARY KEY, ts timestamptz NOT NULL DEFAULT now(), role text NOT NULL, actor text NOT NULL DEFAULT '',
  action text NOT NULL, order_id integer, detail jsonb NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS audit_ts_idx ON audit(ts DESC);
CREATE TABLE IF NOT EXISTS rate_hits (id bigserial PRIMARY KEY, bucket text NOT NULL, key text NOT NULL, ts timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS rate_hits_idx ON rate_hits(bucket, key, ts);
CREATE TABLE IF NOT EXISTS revoked_sessions (hash text PRIMARY KEY, exp timestamptz NOT NULL);
-- v3: cancel audit columns for the manager ledger (older cancelled bills keep NULL; the audit table still has their timestamp)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_by text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS orders_opened_at_idx ON orders(opened_at);
-- v4: managed tables + manager payment takeover
CREATE TABLE IF NOT EXISTS tables (id serial PRIMARY KEY, label text NOT NULL UNIQUE, seats integer, zone text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true, sort integer NOT NULL DEFAULT 0);
INSERT INTO tables(label, sort)
  SELECT t.label, t.ord * 10 FROM settings s, jsonb_array_elements_text(s.value->'tables') WITH ORDINALITY AS t(label, ord)
  WHERE s.key='app' AND jsonb_typeof(s.value->'tables')='array' AND NOT EXISTS (SELECT 1 FROM tables) ON CONFLICT DO NOTHING;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_taken_by_role text NOT NULL DEFAULT 'cashier';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_authorized_by text NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN IF NOT EXISTS photo_ai boolean NOT NULL DEFAULT false;
-- v5: kitchen screen (additive only; existing rows/bills untouched)
ALTER TABLE sections ADD COLUMN IF NOT EXISTS kitchen boolean NOT NULL DEFAULT true;
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS sent_qty integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS kitchen_tickets (
  id serial PRIMARY KEY, order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE, batch_no integer NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','ready','served','cancelled')),
  table_label text NOT NULL DEFAULT '', waiter_name text NOT NULL DEFAULT '', sent_by text NOT NULL DEFAULT '',
  sent_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  preparing_at timestamptz, ready_at timestamptz, served_at timestamptz, UNIQUE (order_id, batch_no));
CREATE INDEX IF NOT EXISTS kitchen_tickets_status_idx ON kitchen_tickets(status, sent_at);
CREATE TABLE IF NOT EXISTS kitchen_items (
  id serial PRIMARY KEY, ticket_id integer NOT NULL REFERENCES kitchen_tickets(id) ON DELETE CASCADE, line_id integer, item_id integer,
  name_om text NOT NULL DEFAULT '', name_am text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '', section_en text NOT NULL DEFAULT '',
  qty integer NOT NULL CHECK (qty > 0), note text NOT NULL DEFAULT '', voided boolean NOT NULL DEFAULT false);
CREATE INDEX IF NOT EXISTS kitchen_items_ticket_idx ON kitchen_items(ticket_id);
CREATE INDEX IF NOT EXISTS kitchen_items_line_idx ON kitchen_items(line_id);

-- v6: idempotent kitchen send (client-generated key; additive only)
ALTER TABLE kitchen_tickets ADD COLUMN IF NOT EXISTS send_key text;
CREATE UNIQUE INDEX IF NOT EXISTS kitchen_tickets_sendkey_uq ON kitchen_tickets(order_id, send_key) WHERE send_key IS NOT NULL;

-- v7: bi-fold print menu content (additive only; also created lazily by lib/printmenu.js; dishes/sections are NOT copied here)
CREATE TABLE IF NOT EXISTS print_menu (id integer PRIMARY KEY CHECK (id = 1), content jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS qr_design (id integer PRIMARY KEY CHECK (id = 1), image bytea, mime text NOT NULL DEFAULT '', settings jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '');

-- v8: bar screen (additive only). Per-dish station; a line snapshots its dish's station when it is ADDED to a bill;
-- each ticket belongs to exactly one station. Existing tickets = kitchen. Defaults only fill NULLs (owner edits are never overwritten).
ALTER TABLE items ADD COLUMN IF NOT EXISTS station text CHECK (station IN ('kitchen','bar'));
UPDATE items i SET station = CASE WHEN s.name_en ~* '(drink|coffee|tea|juice|beverage|smoothie|soda|soft|water|shake|milk|macchiato|espresso|bar|beer|wine|cocktail)' OR s.slug ~* '(drink|coffee|tea|juice|beverage)' THEN 'bar' ELSE 'kitchen' END
  FROM sections s WHERE s.id=i.section_id AND i.station IS NULL;
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS station text CHECK (station IN ('kitchen','bar'));
ALTER TABLE kitchen_tickets ADD COLUMN IF NOT EXISTS station text NOT NULL DEFAULT 'kitchen' CHECK (station IN ('kitchen','bar'));
CREATE INDEX IF NOT EXISTS kitchen_tickets_station_idx ON kitchen_tickets(station, status, sent_at);

-- v9: commercial waiter + ingredient inventory (additive only; existing data preserved)
-- Waiters: PIN auth, zone, table payment permission
ALTER TABLE waiters ADD COLUMN IF NOT EXISTS pin_hash text;
ALTER TABLE waiters ADD COLUMN IF NOT EXISTS zone text NOT NULL DEFAULT '';
ALTER TABLE waiters ADD COLUMN IF NOT EXISTS can_take_payment boolean NOT NULL DEFAULT true;
ALTER TABLE waiters ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Kitchen/Bar tickets: waiter linkage + ready acknowledgement & pickup timestamps
ALTER TABLE kitchen_tickets ADD COLUMN IF NOT EXISTS waiter_id integer REFERENCES waiters(id) ON DELETE SET NULL;
ALTER TABLE kitchen_tickets ADD COLUMN IF NOT EXISTS waiter_ack_at timestamptz;
ALTER TABLE kitchen_tickets ADD COLUMN IF NOT EXISTS picked_up_at timestamptz;
CREATE INDEX IF NOT EXISTS kitchen_tickets_waiter_idx ON kitchen_tickets(waiter_id, status, ready_at);

-- Suppliers
CREATE TABLE IF NOT EXISTS suppliers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_name_uq ON suppliers(lower(name));

-- Ingredients & unit-tracked packaged products
CREATE TABLE IF NOT EXISTS ingredients (
  id serial PRIMARY KEY,
  name text NOT NULL,
  name_am text NOT NULL DEFAULT '',
  name_om text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT '',
  base_unit text NOT NULL CHECK (base_unit IN ('g','ml','pcs')),
  purchase_unit text NOT NULL DEFAULT '',
  purchase_to_base numeric(14,4) NOT NULL DEFAULT 1 CHECK (purchase_to_base > 0),
  current_stock numeric(14,4) NOT NULL DEFAULT 0,
  min_stock numeric(14,4) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  avg_unit_cost numeric(14,6) NOT NULL DEFAULT 0 CHECK (avg_unit_cost >= 0),
  supplier_id integer REFERENCES suppliers(id) ON DELETE SET NULL,
  notes text NOT NULL DEFAULT '',
  is_sellable_unit boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ingredients_name_uq ON ingredients(lower(name));
CREATE INDEX IF NOT EXISTS ingredients_active_idx ON ingredients(active, category);

-- Items: inventory tracking mode, direct unit stock link, auto-86 toggle, low stock threshold
ALTER TABLE items ADD COLUMN IF NOT EXISTS track_mode text NOT NULL DEFAULT 'none' CHECK (track_mode IN ('none','unit','recipe'));
ALTER TABLE items ADD COLUMN IF NOT EXISTS stock_ingredient_id integer REFERENCES ingredients(id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN IF NOT EXISTS auto_86 boolean NOT NULL DEFAULT true;
ALTER TABLE items ADD COLUMN IF NOT EXISTS low_stock_threshold integer NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0);

-- Dish recipes (BOM)
CREATE TABLE IF NOT EXISTS dish_recipes (
  id serial PRIMARY KEY,
  item_id integer NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  ingredient_id integer NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  qty_per_serving numeric(14,4) NOT NULL CHECK (qty_per_serving > 0),
  waste_factor numeric(6,4) NOT NULL DEFAULT 0 CHECK (waste_factor >= 0 AND waste_factor < 10),
  notes text NOT NULL DEFAULT '',
  UNIQUE (item_id, ingredient_id)
);
CREATE INDEX IF NOT EXISTS dish_recipes_item_idx ON dish_recipes(item_id);
CREATE INDEX IF NOT EXISTS dish_recipes_ing_idx ON dish_recipes(ingredient_id);

-- Append-only inventory ledger
CREATE TABLE IF NOT EXISTS inventory_movements (
  id bigserial PRIMARY KEY,
  ingredient_id integer NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('purchase','order_deduction','waste','spoilage','manual_adjustment','stock_count','void_return')),
  qty_delta numeric(14,4) NOT NULL,
  unit_cost numeric(14,6) NOT NULL DEFAULT 0,
  balance_after numeric(14,4) NOT NULL,
  ref_type text NOT NULL DEFAULT '',
  ref_id integer,
  reason text NOT NULL DEFAULT '',
  actor_role text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_movements_ing_idx ON inventory_movements(ingredient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_type_idx ON inventory_movements(type, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_ref_idx ON inventory_movements(ref_type, ref_id);

-- Purchases & purchase lines
CREATE TABLE IF NOT EXISTS purchases (
  id serial PRIMARY KEY,
  supplier_id integer REFERENCES suppliers(id) ON DELETE SET NULL,
  invoice_ref text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  total_cost numeric(14,2) NOT NULL DEFAULT 0,
  actor_role text NOT NULL DEFAULT 'admin',
  actor_name text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS purchase_lines (
  id serial PRIMARY KEY,
  purchase_id integer NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  ingredient_id integer NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  purchase_qty numeric(14,4) NOT NULL CHECK (purchase_qty > 0),
  base_qty numeric(14,4) NOT NULL CHECK (base_qty > 0),
  unit_cost numeric(14,6) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0)
);
CREATE INDEX IF NOT EXISTS purchase_lines_purchase_idx ON purchase_lines(purchase_id);

-- Physical stock counts
CREATE TABLE IF NOT EXISTS stock_counts (
  id serial PRIMARY KEY,
  ingredient_id integer NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  expected_stock numeric(14,4) NOT NULL,
  counted_stock numeric(14,4) NOT NULL CHECK (counted_stock >= 0),
  variance numeric(14,4) NOT NULL,
  reason text NOT NULL DEFAULT '',
  actor_role text NOT NULL DEFAULT 'admin',
  actor_name text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_counts_ing_idx ON stock_counts(ingredient_id, created_at DESC);

-- Version tracking for event-driven waiter notifications
INSERT INTO settings(key, value) VALUES ('waiter_v', '1') ON CONFLICT (key) DO NOTHING;

-- v10: commercial restaurant operations SOP (Odoo POS / Toast / Square style; additive only, zero data loss)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 1;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'fixed';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_approved_by text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_charge numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_waiter_id integer;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_waiter_name text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_breakdown jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shift_id integer;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS canceled_by text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS canceled_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_disposition text NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_by text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_disposition text NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS course_status text NOT NULL DEFAULT 'fired';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_status_note text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS parent_order_id integer;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS split_label text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS orders_shift_idx ON orders(shift_id);
CREATE INDEX IF NOT EXISTS orders_parent_idx ON orders(parent_order_id);

-- Order line modifiers, comp, manager approval & stock disposition
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS stock_disposition text NOT NULL DEFAULT 'none';
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS comped boolean NOT NULL DEFAULT false;
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS comp_reason text NOT NULL DEFAULT '';
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS approved_by text NOT NULL DEFAULT '';
ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS modifiers jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Live floor plan state on tables
ALTER TABLE tables ADD COLUMN IF NOT EXISTS floor_status text NOT NULL DEFAULT 'available';
ALTER TABLE tables ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 0;
ALTER TABLE tables ADD COLUMN IF NOT EXISTS status_note text NOT NULL DEFAULT '';
ALTER TABLE tables ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Cashier shifts & Z-Report ledger
CREATE TABLE IF NOT EXISTS pos_shifts (
  id serial PRIMARY KEY,
  cashier_id integer,
  cashier_name text NOT NULL DEFAULT '',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opening_cash numeric(12,2) NOT NULL DEFAULT 0,
  expected_cash numeric(12,2) NOT NULL DEFAULT 0,
  counted_cash numeric(12,2),
  cash_variance numeric(12,2),
  total_sales numeric(12,2) NOT NULL DEFAULT 0,
  total_tips numeric(12,2) NOT NULL DEFAULT 0,
  total_discounts numeric(12,2) NOT NULL DEFAULT 0,
  total_voids numeric(12,2) NOT NULL DEFAULT 0,
  total_refunds numeric(12,2) NOT NULL DEFAULT 0,
  total_waste_est numeric(12,2) NOT NULL DEFAULT 0,
  payment_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  tips_by_waiter jsonb NOT NULL DEFAULT '[]'::jsonb,
  bills_count integer NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  closed_by text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pos_shifts_status_idx ON pos_shifts(status, opened_at DESC);

-- Cash drawer movements (cash in, petty cash out, tip payout)
CREATE TABLE IF NOT EXISTS cash_movements (
  id serial PRIMARY KEY,
  shift_id integer NOT NULL REFERENCES pos_shifts(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('cash_in','cash_out','tip_payout')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cash_movements_shift_idx ON cash_movements(shift_id, created_at DESC);

-- Immutable commercial operations audit log
CREATE TABLE IF NOT EXISTS order_audit_logs (
  id bigserial PRIMARY KEY,
  order_id integer,
  action text NOT NULL CHECK (action IN (
    'created','sent_to_kds','item_voided','order_canceled','manager_override',
    'discount_applied','comp_applied','tip_added','table_transferred','bill_split',
    'paid','refunded','shift_opened','shift_closed','cash_movement','bill_requested','table_cleaned'
  )),
  actor_role text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  approved_by text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  amount_delta numeric(12,2) NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_audit_logs_order_idx ON order_audit_logs(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_audit_logs_action_idx ON order_audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS order_audit_logs_created_idx ON order_audit_logs(created_at DESC);

--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (Debian 17.12-0+deb13u1)
-- Dumped by pg_dump version 17.12 (Debian 17.12-0+deb13u1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit (
    id bigint NOT NULL,
    ts timestamp with time zone DEFAULT now() NOT NULL,
    role text NOT NULL,
    actor text DEFAULT ''::text NOT NULL,
    action text NOT NULL,
    order_id integer,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_id_seq OWNED BY public.audit.id;


--
-- Name: cashiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cashiers (
    id integer NOT NULL,
    name text NOT NULL,
    pin_hash text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: cashiers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cashiers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cashiers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cashiers_id_seq OWNED BY public.cashiers.id;


--
-- Name: dish_recipes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dish_recipes (
    id integer NOT NULL,
    item_id integer NOT NULL,
    ingredient_id integer NOT NULL,
    qty_per_serving numeric(14,4) NOT NULL,
    waste_factor numeric(6,4) DEFAULT 0 NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    CONSTRAINT dish_recipes_qty_per_serving_check CHECK ((qty_per_serving > (0)::numeric)),
    CONSTRAINT dish_recipes_waste_factor_check CHECK (((waste_factor >= (0)::numeric) AND (waste_factor < (10)::numeric)))
);


--
-- Name: dish_recipes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dish_recipes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dish_recipes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.dish_recipes_id_seq OWNED BY public.dish_recipes.id;


--
-- Name: ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredients (
    id integer NOT NULL,
    name text NOT NULL,
    name_am text DEFAULT ''::text NOT NULL,
    name_om text DEFAULT ''::text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    base_unit text NOT NULL,
    purchase_unit text DEFAULT ''::text NOT NULL,
    purchase_to_base numeric(14,4) DEFAULT 1 NOT NULL,
    current_stock numeric(14,4) DEFAULT 0 NOT NULL,
    min_stock numeric(14,4) DEFAULT 0 NOT NULL,
    avg_unit_cost numeric(14,6) DEFAULT 0 NOT NULL,
    supplier_id integer,
    notes text DEFAULT ''::text NOT NULL,
    is_sellable_unit boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ingredients_avg_unit_cost_check CHECK ((avg_unit_cost >= (0)::numeric)),
    CONSTRAINT ingredients_base_unit_check CHECK ((base_unit = ANY (ARRAY['g'::text, 'ml'::text, 'pcs'::text]))),
    CONSTRAINT ingredients_min_stock_check CHECK ((min_stock >= (0)::numeric)),
    CONSTRAINT ingredients_purchase_to_base_check CHECK ((purchase_to_base > (0)::numeric))
);


--
-- Name: ingredients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ingredients_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ingredients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ingredients_id_seq OWNED BY public.ingredients.id;


--
-- Name: inventory_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_movements (
    id bigint NOT NULL,
    ingredient_id integer NOT NULL,
    type text NOT NULL,
    qty_delta numeric(14,4) NOT NULL,
    unit_cost numeric(14,6) DEFAULT 0 NOT NULL,
    balance_after numeric(14,4) NOT NULL,
    ref_type text DEFAULT ''::text NOT NULL,
    ref_id integer,
    reason text DEFAULT ''::text NOT NULL,
    actor_role text DEFAULT ''::text NOT NULL,
    actor_name text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_movements_type_check CHECK ((type = ANY (ARRAY['purchase'::text, 'order_deduction'::text, 'waste'::text, 'spoilage'::text, 'manual_adjustment'::text, 'stock_count'::text, 'void_return'::text])))
);


--
-- Name: inventory_movements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventory_movements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inventory_movements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventory_movements_id_seq OWNED BY public.inventory_movements.id;


--
-- Name: items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.items (
    id integer NOT NULL,
    section_id integer NOT NULL,
    name_om text DEFAULT ''::text NOT NULL,
    name_am text DEFAULT ''::text NOT NULL,
    name_en text DEFAULT ''::text NOT NULL,
    description_en text DEFAULT ''::text NOT NULL,
    price integer NOT NULL,
    photo_default text DEFAULT ''::text NOT NULL,
    upload text DEFAULT ''::text NOT NULL,
    photo_removed boolean DEFAULT false NOT NULL,
    available boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    price_note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    photo_ai boolean DEFAULT false NOT NULL,
    station text,
    track_mode text DEFAULT 'none'::text NOT NULL,
    stock_ingredient_id integer,
    auto_86 boolean DEFAULT true NOT NULL,
    low_stock_threshold integer DEFAULT 5 NOT NULL,
    CONSTRAINT items_low_stock_threshold_check CHECK ((low_stock_threshold >= 0)),
    CONSTRAINT items_price_check CHECK (((price >= 0) AND (price <= 1000000))),
    CONSTRAINT items_station_check CHECK ((station = ANY (ARRAY['kitchen'::text, 'bar'::text]))),
    CONSTRAINT items_track_mode_check CHECK ((track_mode = ANY (ARRAY['none'::text, 'unit'::text, 'recipe'::text])))
);


--
-- Name: items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.items_id_seq OWNED BY public.items.id;


--
-- Name: kitchen_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kitchen_items (
    id integer NOT NULL,
    ticket_id integer NOT NULL,
    line_id integer,
    item_id integer,
    name_om text DEFAULT ''::text NOT NULL,
    name_am text DEFAULT ''::text NOT NULL,
    name_en text DEFAULT ''::text NOT NULL,
    section_en text DEFAULT ''::text NOT NULL,
    qty integer NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    voided boolean DEFAULT false NOT NULL,
    CONSTRAINT kitchen_items_qty_check CHECK ((qty > 0))
);


--
-- Name: kitchen_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.kitchen_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: kitchen_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.kitchen_items_id_seq OWNED BY public.kitchen_items.id;


--
-- Name: kitchen_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kitchen_tickets (
    id integer NOT NULL,
    order_id integer NOT NULL,
    batch_no integer NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    table_label text DEFAULT ''::text NOT NULL,
    waiter_name text DEFAULT ''::text NOT NULL,
    sent_by text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    preparing_at timestamp with time zone,
    ready_at timestamp with time zone,
    served_at timestamp with time zone,
    send_key text,
    station text DEFAULT 'kitchen'::text NOT NULL,
    waiter_id integer,
    waiter_ack_at timestamp with time zone,
    picked_up_at timestamp with time zone,
    CONSTRAINT kitchen_tickets_station_check CHECK ((station = ANY (ARRAY['kitchen'::text, 'bar'::text]))),
    CONSTRAINT kitchen_tickets_status_check CHECK ((status = ANY (ARRAY['new'::text, 'preparing'::text, 'ready'::text, 'served'::text, 'cancelled'::text])))
);


--
-- Name: kitchen_tickets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.kitchen_tickets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: kitchen_tickets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.kitchen_tickets_id_seq OWNED BY public.kitchen_tickets.id;


--
-- Name: order_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_lines (
    id integer NOT NULL,
    order_id integer NOT NULL,
    item_id integer,
    name_om text DEFAULT ''::text NOT NULL,
    name_am text DEFAULT ''::text NOT NULL,
    name_en text DEFAULT ''::text NOT NULL,
    section_id integer,
    section_en text DEFAULT ''::text NOT NULL,
    unit_price integer NOT NULL,
    qty integer NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    voided boolean DEFAULT false NOT NULL,
    void_reason text DEFAULT ''::text NOT NULL,
    voided_by text DEFAULT ''::text NOT NULL,
    voided_at timestamp with time zone,
    created_by text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_qty integer DEFAULT 0 NOT NULL,
    station text,
    CONSTRAINT order_lines_qty_check CHECK (((qty > 0) AND (qty <= 99))),
    CONSTRAINT order_lines_station_check CHECK ((station = ANY (ARRAY['kitchen'::text, 'bar'::text])))
);


--
-- Name: order_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.order_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: order_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.order_lines_id_seq OWNED BY public.order_lines.id;


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id integer NOT NULL,
    table_label text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    waiter_id integer,
    waiter_name text DEFAULT ''::text NOT NULL,
    opened_by text DEFAULT ''::text NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    discount integer DEFAULT 0 NOT NULL,
    discount_reason text DEFAULT ''::text NOT NULL,
    receipt_no integer,
    receipt_text text DEFAULT ''::text NOT NULL,
    subtotal integer,
    service_pct numeric(5,2),
    vat_pct numeric(5,2),
    service integer,
    vat integer,
    total integer,
    method text DEFAULT ''::text NOT NULL,
    tendered integer,
    change_given integer,
    paid_at timestamp with time zone,
    paid_by text DEFAULT ''::text NOT NULL,
    cashier_id integer,
    cancel_reason text DEFAULT ''::text NOT NULL,
    cancelled_at timestamp with time zone,
    cancelled_by text DEFAULT ''::text NOT NULL,
    payment_taken_by_role text DEFAULT 'cashier'::text NOT NULL,
    payment_authorized_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'cancelled'::text])))
);


--
-- Name: orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.orders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.orders_id_seq OWNED BY public.orders.id;


--
-- Name: print_menu; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.print_menu (
    id integer NOT NULL,
    content jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT print_menu_id_check CHECK ((id = 1))
);


--
-- Name: purchase_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_lines (
    id integer NOT NULL,
    purchase_id integer NOT NULL,
    ingredient_id integer NOT NULL,
    purchase_qty numeric(14,4) NOT NULL,
    base_qty numeric(14,4) NOT NULL,
    unit_cost numeric(14,6) NOT NULL,
    line_total numeric(14,2) NOT NULL,
    CONSTRAINT purchase_lines_base_qty_check CHECK ((base_qty > (0)::numeric)),
    CONSTRAINT purchase_lines_line_total_check CHECK ((line_total >= (0)::numeric)),
    CONSTRAINT purchase_lines_purchase_qty_check CHECK ((purchase_qty > (0)::numeric)),
    CONSTRAINT purchase_lines_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


--
-- Name: purchase_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: purchase_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.purchase_lines_id_seq OWNED BY public.purchase_lines.id;


--
-- Name: purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchases (
    id integer NOT NULL,
    supplier_id integer,
    invoice_ref text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    total_cost numeric(14,2) DEFAULT 0 NOT NULL,
    actor_role text DEFAULT 'admin'::text NOT NULL,
    actor_name text DEFAULT 'admin'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.purchases_id_seq OWNED BY public.purchases.id;


--
-- Name: qr_design; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.qr_design (
    id integer NOT NULL,
    image bytea,
    mime text DEFAULT ''::text NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT qr_design_id_check CHECK ((id = 1))
);


--
-- Name: rate_hits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rate_hits (
    id bigint NOT NULL,
    bucket text NOT NULL,
    key text NOT NULL,
    ts timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rate_hits_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rate_hits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rate_hits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rate_hits_id_seq OWNED BY public.rate_hits.id;


--
-- Name: revoked_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.revoked_sessions (
    hash text NOT NULL,
    exp timestamp with time zone NOT NULL
);


--
-- Name: sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sections (
    id integer NOT NULL,
    slug text NOT NULL,
    name_om text DEFAULT ''::text NOT NULL,
    name_am text DEFAULT ''::text NOT NULL,
    name_en text DEFAULT ''::text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    visible boolean DEFAULT true NOT NULL,
    kitchen boolean DEFAULT true NOT NULL
);


--
-- Name: sections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sections_id_seq OWNED BY public.sections.id;


--
-- Name: settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: stock_counts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_counts (
    id integer NOT NULL,
    ingredient_id integer NOT NULL,
    expected_stock numeric(14,4) NOT NULL,
    counted_stock numeric(14,4) NOT NULL,
    variance numeric(14,4) NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    actor_role text DEFAULT 'admin'::text NOT NULL,
    actor_name text DEFAULT 'admin'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stock_counts_counted_stock_check CHECK ((counted_stock >= (0)::numeric))
);


--
-- Name: stock_counts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_counts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_counts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_counts_id_seq OWNED BY public.stock_counts.id;


--
-- Name: suppliers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.suppliers (
    id integer NOT NULL,
    name text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: suppliers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.suppliers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: suppliers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.suppliers_id_seq OWNED BY public.suppliers.id;


--
-- Name: tables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tables (
    id integer NOT NULL,
    label text NOT NULL,
    seats integer,
    zone text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL
);


--
-- Name: tables_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tables_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tables_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tables_id_seq OWNED BY public.tables.id;


--
-- Name: uploads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.uploads (
    name text NOT NULL,
    content_type text NOT NULL,
    data bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: waiters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.waiters (
    id integer NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    pin_hash text,
    zone text DEFAULT ''::text NOT NULL,
    can_take_payment boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: waiters_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.waiters_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: waiters_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.waiters_id_seq OWNED BY public.waiters.id;


--
-- Name: audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit ALTER COLUMN id SET DEFAULT nextval('public.audit_id_seq'::regclass);


--
-- Name: cashiers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cashiers ALTER COLUMN id SET DEFAULT nextval('public.cashiers_id_seq'::regclass);


--
-- Name: dish_recipes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_recipes ALTER COLUMN id SET DEFAULT nextval('public.dish_recipes_id_seq'::regclass);


--
-- Name: ingredients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients ALTER COLUMN id SET DEFAULT nextval('public.ingredients_id_seq'::regclass);


--
-- Name: inventory_movements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements ALTER COLUMN id SET DEFAULT nextval('public.inventory_movements_id_seq'::regclass);


--
-- Name: items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items ALTER COLUMN id SET DEFAULT nextval('public.items_id_seq'::regclass);


--
-- Name: kitchen_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_items ALTER COLUMN id SET DEFAULT nextval('public.kitchen_items_id_seq'::regclass);


--
-- Name: kitchen_tickets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets ALTER COLUMN id SET DEFAULT nextval('public.kitchen_tickets_id_seq'::regclass);


--
-- Name: order_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_lines ALTER COLUMN id SET DEFAULT nextval('public.order_lines_id_seq'::regclass);


--
-- Name: orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders ALTER COLUMN id SET DEFAULT nextval('public.orders_id_seq'::regclass);


--
-- Name: purchase_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_lines ALTER COLUMN id SET DEFAULT nextval('public.purchase_lines_id_seq'::regclass);


--
-- Name: purchases id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases ALTER COLUMN id SET DEFAULT nextval('public.purchases_id_seq'::regclass);


--
-- Name: rate_hits id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_hits ALTER COLUMN id SET DEFAULT nextval('public.rate_hits_id_seq'::regclass);


--
-- Name: sections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections ALTER COLUMN id SET DEFAULT nextval('public.sections_id_seq'::regclass);


--
-- Name: stock_counts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_counts ALTER COLUMN id SET DEFAULT nextval('public.stock_counts_id_seq'::regclass);


--
-- Name: suppliers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers ALTER COLUMN id SET DEFAULT nextval('public.suppliers_id_seq'::regclass);


--
-- Name: tables id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables ALTER COLUMN id SET DEFAULT nextval('public.tables_id_seq'::regclass);


--
-- Name: waiters id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.waiters ALTER COLUMN id SET DEFAULT nextval('public.waiters_id_seq'::regclass);


--
-- Data for Name: audit; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.audit VALUES
	(1, '2026-12-25 00:00:21.69565+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(2, '2026-12-25 00:15:14.617604+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(3, '2026-12-25 00:15:14.738713+03', 'waiter', 'Abebe', 'waiter_open_table', 1, '{"table": "1", "waiter": "Abebe"}'),
	(4, '2026-12-25 00:16:14.016162+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(5, '2026-12-25 00:16:14.136338+03', 'waiter', 'Abebe', 'waiter_open_table', 2, '{"table": "1", "waiter": "Abebe"}'),
	(6, '2026-12-25 00:16:14.256293+03', 'waiter', 'Abebe', 'add_line', 2, '{"qty": 1, "item": "Barkot special burger", "note": "", "price": 880}'),
	(7, '2026-12-25 00:17:03.66091+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(8, '2026-12-25 00:17:03.784498+03', 'waiter', 'Abebe', 'waiter_open_table', 3, '{"table": "1", "waiter": "Abebe"}'),
	(9, '2026-12-25 00:17:04.053935+03', 'waiter', 'Abebe', 'add_line', 3, '{"qty": 1, "item": "Barkot special burger", "note": "", "price": 880}'),
	(10, '2026-12-25 00:17:52.74579+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(11, '2026-12-25 00:17:52.866411+03', 'waiter', 'Abebe', 'waiter_open_table', 4, '{"table": "1", "waiter": "Abebe"}'),
	(12, '2026-12-25 00:17:53.136622+03', 'waiter', 'Abebe', 'add_line', 4, '{"qty": 1, "item": "Barkot special burger", "note": "", "price": 880}'),
	(13, '2026-12-25 00:17:53.685504+03', 'waiter', 'Abebe', 'add_line', 4, '{"qty": 1, "item": "Water1L", "note": "", "price": 70}'),
	(14, '2026-12-25 00:17:54.234238+03', 'waiter', 'Abebe', 'add_line', 4, '{"qty": 1, "item": "Sprees Juice", "note": "", "price": 300}'),
	(15, '2026-12-25 00:18:45.723921+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(16, '2026-12-25 00:18:45.847894+03', 'waiter', 'Abebe', 'waiter_open_table', 5, '{"table": "1", "waiter": "Abebe"}'),
	(17, '2026-12-25 00:18:46.11839+03', 'waiter', 'Abebe', 'add_line', 5, '{"qty": 1, "item": "Barkot special burger", "note": "", "price": 880}'),
	(18, '2026-12-25 00:18:46.667552+03', 'waiter', 'Abebe', 'add_line', 5, '{"qty": 1, "item": "Water1L", "note": "", "price": 70}'),
	(19, '2026-12-25 00:18:47.215768+03', 'waiter', 'Abebe', 'add_line', 5, '{"qty": 1, "item": "Sprees Juice", "note": "", "price": 300}'),
	(20, '2026-12-25 00:18:47.633596+03', 'waiter', 'Abebe', 'send_kitchen', 5, '{"qty": 3, "batch": 2, "lines": 3, "stations": ["kitchen", "bar"], "inventory_deductions": 5}'),
	(21, '2026-12-25 00:18:48.474829+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(22, '2026-12-25 00:18:48.54714+03', 'kitchen', 'kitchen', 'kitchen_status', 5, '{"batch": 1, "status": "preparing", "waiter_id": 1}'),
	(23, '2026-12-25 00:18:49.113942+03', 'kitchen', 'kitchen', 'kitchen_status', 5, '{"batch": 1, "status": "ready", "waiter_id": 1}'),
	(24, '2026-12-25 00:18:50.323454+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(25, '2026-12-25 00:18:50.397613+03', 'bar', 'bar', 'bar_status', 5, '{"batch": 2, "status": "preparing", "waiter_id": 1}'),
	(26, '2026-12-25 00:18:50.831287+03', 'bar', 'bar', 'bar_status', 5, '{"batch": 2, "status": "ready", "waiter_id": 1}'),
	(27, '2026-12-25 00:18:51.414618+03', 'waiter', 'Abebe', 'waiter_pickup', 5, '{"batch": 1, "station": "kitchen", "ticket_id": 1}'),
	(28, '2026-12-25 00:18:52.334128+03', 'waiter', 'Abebe', 'pay', 5, '{"role": "waiter", "total": 1250, "change": 0, "method": "cash", "tendered": 1250, "entered_by": "Abebe", "receipt_no": 1, "collected_by": "Abebe"}'),
	(29, '2026-12-25 00:18:54.354641+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(30, '2026-12-25 00:19:35.223162+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(31, '2026-12-25 00:19:35.346861+03', 'waiter', 'Abebe', 'waiter_open_table', 6, '{"table": "1", "waiter": "Abebe"}'),
	(32, '2026-12-25 00:19:35.616512+03', 'waiter', 'Abebe', 'add_line', 6, '{"qty": 1, "item": "Barkot special burger", "note": "", "price": 880}'),
	(33, '2026-12-25 00:19:36.165555+03', 'waiter', 'Abebe', 'add_line', 6, '{"qty": 1, "item": "Water1L", "note": "", "price": 70}'),
	(34, '2026-12-25 00:19:36.714916+03', 'waiter', 'Abebe', 'add_line', 6, '{"qty": 1, "item": "Sprees Juice", "note": "", "price": 300}'),
	(35, '2026-12-25 00:19:37.130958+03', 'waiter', 'Abebe', 'send_kitchen', 6, '{"qty": 3, "batch": 2, "lines": 3, "stations": ["kitchen", "bar"], "inventory_deductions": 5}'),
	(36, '2026-12-25 00:19:37.939461+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(37, '2026-12-25 00:19:38.011997+03', 'kitchen', 'kitchen', 'kitchen_status', 6, '{"batch": 1, "status": "preparing", "waiter_id": 1}'),
	(38, '2026-12-25 00:19:38.578662+03', 'kitchen', 'kitchen', 'kitchen_status', 6, '{"batch": 1, "status": "ready", "waiter_id": 1}'),
	(39, '2026-12-25 00:19:39.774054+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(40, '2026-12-25 00:19:39.845239+03', 'bar', 'bar', 'bar_status', 6, '{"batch": 2, "status": "preparing", "waiter_id": 1}'),
	(41, '2026-12-25 00:19:40.279075+03', 'bar', 'bar', 'bar_status', 6, '{"batch": 2, "status": "ready", "waiter_id": 1}'),
	(42, '2026-12-25 00:19:40.862884+03', 'waiter', 'Abebe', 'waiter_pickup', 6, '{"batch": 1, "station": "kitchen", "ticket_id": 3}'),
	(43, '2026-12-25 00:19:41.780829+03', 'waiter', 'Abebe', 'pay', 6, '{"role": "waiter", "total": 1250, "change": 0, "method": "cash", "tendered": 1250, "entered_by": "Abebe", "receipt_no": 1, "collected_by": "Abebe"}'),
	(44, '2026-12-25 00:19:43.747316+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(45, '2026-12-25 00:19:58.469449+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(46, '2026-12-25 00:19:58.514201+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(47, '2026-12-25 00:19:58.556355+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(48, '2026-12-25 00:19:58.592342+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(49, '2026-12-25 00:19:58.637738+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 9, "name": "Abebe", "zone": "Terrace", "has_pin": true, "can_take_payment": true}'),
	(50, '2026-12-25 00:19:58.671696+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 10, "name": "Tigist", "zone": "Indoor", "has_pin": true, "can_take_payment": false}');
INSERT INTO public.audit VALUES
	(51, '2026-12-25 00:19:59.146542+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(52, '2026-12-25 00:19:59.181965+03', 'waiter', 'Tigist', 'login', NULL, '{}'),
	(53, '2026-12-25 00:19:59.186489+03', 'admin', 'Admin', 'supplier_add', NULL, '{"id": 6, "name": "Addis Roasters"}'),
	(54, '2026-12-25 00:19:59.188362+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 16, "name": "Coffee Beans Test", "base_unit": "g", "current_stock": 100}'),
	(55, '2026-12-25 00:19:59.19127+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 17, "name": "Fresh Milk Test", "base_unit": "ml", "current_stock": 1000}'),
	(56, '2026-12-25 00:19:59.193619+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 18, "name": "Bottled Water 500ml Test", "base_unit": "pcs", "current_stock": 2}'),
	(57, '2026-12-25 00:19:59.196+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 200, "purchase_id": 1}'),
	(58, '2026-12-25 00:19:59.203958+03', 'admin', 'admin', 'item_add', NULL, '{"id": 93, "name": "Test Signature Latte Cake", "price": 200}'),
	(59, '2026-12-25 00:19:59.206385+03', 'admin', 'admin', 'item_add', NULL, '{"id": 94, "name": "Test Signature Macchiato", "price": 100}'),
	(60, '2026-12-25 00:19:59.208571+03', 'admin', 'admin', 'item_add', NULL, '{"id": 95, "name": "Test Bottled Water", "price": 50}'),
	(61, '2026-12-25 00:19:59.210187+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 94, "track_mode": "recipe"}'),
	(62, '2026-12-25 00:19:59.214505+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 93, "track_mode": "recipe"}'),
	(64, '2026-12-25 00:19:59.522832+03', 'waiter', 'Abebe', 'waiter_open_table', 7, '{"table": "W1", "waiter": "Abebe"}'),
	(66, '2026-12-25 00:19:59.535907+03', 'waiter', 'Abebe', 'add_line', 7, '{"qty": 1, "item": "Test Signature Macchiato", "note": "", "price": 100}'),
	(67, '2026-12-25 00:19:59.540492+03', 'waiter', 'Abebe', 'add_line', 7, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(68, '2026-12-25 00:19:59.544273+03', 'waiter', 'Abebe', 'send_kitchen', 7, '{"qty": 3, "batch": 2, "lines": 3, "stations": ["kitchen", "bar"], "inventory_deductions": 3}'),
	(69, '2026-12-25 00:19:59.561446+03', 'kitchen', 'kitchen', 'kitchen_status', 7, '{"batch": 1, "status": "preparing", "waiter_id": 9}'),
	(72, '2026-12-25 00:19:59.567595+03', 'bar', 'bar', 'bar_status', 7, '{"batch": 2, "status": "ready", "waiter_id": 9}'),
	(79, '2026-12-25 00:20:00.018892+03', 'waiter', 'Abebe', 'add_line', 9, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(80, '2026-12-25 00:20:00.022735+03', 'waiter', 'Abebe', 'send_kitchen', 8, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["bar"], "inventory_deductions": 1}'),
	(81, '2026-12-25 00:20:00.037108+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 240, "purchase_id": 2}'),
	(84, '2026-12-25 00:20:00.052842+03', 'waiter', 'Abebe', 'waiter_open_table', 10, '{"table": "W4", "waiter": "Abebe"}'),
	(85, '2026-12-25 00:20:00.05585+03', 'waiter', 'Abebe', 'add_line', 10, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(86, '2026-12-25 00:20:00.060605+03', 'waiter', 'Abebe', 'void_line', 10, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Changed mind", "inventory": {"action": "none"}}'),
	(91, '2026-12-25 00:20:00.087032+03', 'waiter', 'Abebe', 'add_line', 11, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(92, '2026-12-25 00:20:00.089723+03', 'waiter', 'Abebe', 'send_kitchen', 11, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 1}'),
	(93, '2026-12-25 00:20:00.094615+03', 'kitchen', 'kitchen', 'kitchen_status', 11, '{"batch": 1, "status": "preparing", "waiter_id": 9}'),
	(94, '2026-12-25 00:20:00.098293+03', 'waiter', 'Abebe', 'void_line', 11, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Burnt", "inventory": {"wasted": [{"est_cost": 41.67, "wasted_qty": 50, "ingredient_id": 16}], "returned": []}}'),
	(95, '2026-12-25 00:20:00.103597+03', 'admin', 'Admin', 'inventory_spoilage', NULL, '{"name": "Fresh Milk Test", "reason": "Expired carton", "qty_delta": -50, "balance_after": 800, "ingredient_id": 17}'),
	(96, '2026-12-25 00:20:00.106003+03', 'admin', 'Admin', 'stock_count', NULL, '{"name": "Fresh Milk Test", "counted": 790, "expected": 800, "variance": -10, "ingredient_id": 17}'),
	(97, '2026-12-25 00:20:00.674842+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(98, '2026-12-25 00:20:00.726212+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(102, '2026-12-25 00:20:00.838561+03', 'cashier', 'Test', 'add_line', 12, '{"qty": 2, "item": "Barkot special burger", "note": "no onion", "price": 880}'),
	(106, '2026-12-25 00:20:00.866375+03', 'cashier', 'Test', 'add_line', 12, '{"qty": 1, "item": "Mango Juice", "note": "", "price": 320}'),
	(107, '2026-12-25 00:20:00.869288+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 49, "name": "Mango Juice", "price": 320, "station": "kitchen", "available": true, "from_price": 320, "from_station": "bar"}'),
	(108, '2026-12-25 00:20:00.871166+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 48, "name": "Sprees Juice", "price": 300, "station": "kitchen", "available": true, "from_price": 300, "from_station": "bar"}'),
	(109, '2026-12-25 00:20:00.876497+03', 'cashier', 'Test', 'send_kitchen', 12, '{"qty": 1, "batch": 3, "lines": 1, "stations": ["bar"], "inventory_deductions": 1}'),
	(117, '2026-12-25 00:20:01.014317+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(124, '2026-12-25 00:20:01.19035+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(125, '2026-12-25 00:20:01.632321+03', 'cashier', 'Cashier', 'open_table', 14, '{"table": "RA30", "waiter": "Abebe"}'),
	(126, '2026-12-25 00:20:01.634451+03', 'cashier', 'Cashier', 'open_table', 15, '{"table": "RB33", "waiter": "Abebe"}'),
	(127, '2026-12-25 00:20:01.636522+03', 'cashier', 'Cashier', 'open_table', 16, '{"table": "RC35", "waiter": "Abebe"}'),
	(63, '2026-12-25 00:19:59.218379+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 95, "track_mode": "unit"}'),
	(65, '2026-12-25 00:19:59.529082+03', 'waiter', 'Abebe', 'add_line', 7, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(70, '2026-12-25 00:19:59.56337+03', 'kitchen', 'kitchen', 'kitchen_status', 7, '{"batch": 1, "status": "ready", "waiter_id": 9}'),
	(71, '2026-12-25 00:19:59.565724+03', 'bar', 'bar', 'bar_status', 7, '{"batch": 2, "status": "preparing", "waiter_id": 9}'),
	(100, '2026-12-25 00:20:00.823449+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(101, '2026-12-25 00:20:00.83565+03', 'cashier', 'Test', 'open_table', 12, '{"table": "1", "waiter": "Abebe"}'),
	(103, '2026-12-25 00:20:00.843083+03', 'cashier', 'Test', 'add_line', 12, '{"qty": 1, "item": "Sprees Juice", "note": "", "price": 300}'),
	(104, '2026-12-25 00:20:00.847963+03', 'cashier', 'Test', 'send_kitchen', 12, '{"qty": 3, "batch": 2, "lines": 2, "stations": ["kitchen", "bar"], "inventory_deductions": 4}');
INSERT INTO public.audit VALUES
	(105, '2026-12-25 00:20:00.863369+03', 'bar', 'bar', 'bar_status', 6, '{"batch": 2, "status": "ready", "waiter_id": 1}'),
	(110, '2026-12-25 00:20:00.885953+03', 'cashier', 'Test', 'add_line', 12, '{"qty": 1, "item": "Sprees Juice", "note": "new", "price": 300}'),
	(111, '2026-12-25 00:20:00.88877+03', 'cashier', 'Test', 'send_kitchen', 12, '{"qty": 1, "batch": 4, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 1}'),
	(112, '2026-12-25 00:20:00.898706+03', 'bar', 'bar', 'bar_status', 6, '{"batch": 2, "status": "preparing", "waiter_id": 1}'),
	(113, '2026-12-25 00:20:00.900757+03', 'bar', 'bar', 'bar_status', 6, '{"batch": 2, "status": "served", "waiter_id": 1}'),
	(114, '2026-12-25 00:20:00.905328+03', 'kitchen', 'kitchen', 'kitchen_status', 6, '{"batch": 1, "status": "preparing", "waiter_id": 1}'),
	(115, '2026-12-25 00:20:00.907369+03', 'kitchen', 'kitchen', 'kitchen_status', 6, '{"batch": 1, "status": "ready", "waiter_id": 1}'),
	(116, '2026-12-25 00:20:00.910046+03', 'kitchen', 'kitchen', 'kitchen_status', 6, '{"batch": 1, "status": "served", "waiter_id": 1}'),
	(118, '2026-12-25 00:20:01.02801+03', 'cashier', 'Cashier', 'open_table', 13, '{"table": "I26", "waiter": "Abebe"}'),
	(119, '2026-12-25 00:20:01.031356+03', 'cashier', 'Cashier', 'add_line', 13, '{"qty": 2, "item": "Cheese burger", "note": "", "price": 640}'),
	(120, '2026-12-25 00:20:01.037615+03', 'cashier', 'Cashier', 'send_kitchen', 13, '{"qty": 2, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 3}'),
	(73, '2026-12-25 00:19:59.980474+03', 'waiter', 'Abebe', 'waiter_ack', 7, '{"batch": 2, "station": "bar", "ticket_id": 6}'),
	(74, '2026-12-25 00:19:59.983084+03', 'waiter', 'Abebe', 'waiter_pickup', 7, '{"batch": 2, "station": "bar", "ticket_id": 6}'),
	(75, '2026-12-25 00:19:59.991148+03', 'waiter', 'Abebe', 'pay', 7, '{"role": "waiter", "total": 350, "change": 150, "method": "cash", "tendered": 500, "entered_by": "Abebe", "receipt_no": 2, "collected_by": "Abebe"}'),
	(76, '2026-12-25 00:20:00.009416+03', 'waiter', 'Abebe', 'waiter_open_table', 8, '{"table": "W2", "waiter": "Abebe"}'),
	(77, '2026-12-25 00:20:00.011043+03', 'waiter', 'Abebe', 'waiter_open_table', 9, '{"table": "W3", "waiter": "Abebe"}'),
	(78, '2026-12-25 00:20:00.014412+03', 'waiter', 'Abebe', 'add_line', 8, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(82, '2026-12-25 00:20:00.043411+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 95, "name": "Test Bottled Water", "price": 50, "station": "bar", "available": false, "from_price": 50, "from_station": "bar"}'),
	(83, '2026-12-25 00:20:00.044878+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 240, "purchase_id": 3}'),
	(87, '2026-12-25 00:20:00.067685+03', 'waiter', 'Abebe', 'add_line', 10, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(88, '2026-12-25 00:20:00.070842+03', 'waiter', 'Abebe', 'send_kitchen', 10, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 1}'),
	(89, '2026-12-25 00:20:00.077859+03', 'waiter', 'Abebe', 'void_line', 10, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Customer left", "inventory": {"wasted": [], "returned": [{"qty_delta": 50, "balance_after": 228, "ingredient_id": 16}]}}'),
	(90, '2026-12-25 00:20:00.084269+03', 'waiter', 'Abebe', 'waiter_open_table', 11, '{"table": "W5", "waiter": "Abebe"}'),
	(99, '2026-12-25 00:20:00.774979+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(121, '2026-12-25 00:20:01.061254+03', 'cashier', 'Cashier', 'add_qty', 13, '{"qty": 1, "item": "Cheese burger", "new_qty": 3}'),
	(122, '2026-12-25 00:20:01.063865+03', 'cashier', 'Cashier', 'send_kitchen', 13, '{"qty": 1, "batch": 2, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 3}'),
	(123, '2026-12-25 00:20:01.069454+03', 'cashier', 'Cashier', 'cancel_bill', 13, '{"total": 1920, "reason": "test"}'),
	(128, '2026-12-25 00:20:10.552617+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(129, '2026-12-25 00:20:10.59012+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(130, '2026-12-25 00:20:10.627078+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(131, '2026-12-25 00:20:10.668019+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(132, '2026-12-25 00:20:10.684535+03', 'cashier', 'Test', 'open_table', 17, '{"table": "1", "waiter": "Abebe"}'),
	(133, '2026-12-25 00:20:10.689532+03', 'cashier', 'Test', 'add_line', 17, '{"qty": 2, "item": "Barkot special burger", "note": "no onion", "price": 880}'),
	(134, '2026-12-25 00:20:10.695891+03', 'cashier', 'Test', 'add_line', 17, '{"qty": 1, "item": "Papaya Juice", "note": "", "price": 260}'),
	(135, '2026-12-25 00:20:10.702232+03', 'cashier', 'Test', 'send_kitchen', 17, '{"qty": 3, "batch": 2, "lines": 2, "stations": ["kitchen", "bar"], "inventory_deductions": 3}'),
	(136, '2026-12-25 00:20:10.724586+03', 'bar', 'bar', 'bar_status', 17, '{"batch": 2, "status": "ready", "waiter_id": 1}'),
	(137, '2026-12-25 00:20:10.728754+03', 'cashier', 'Test', 'add_line', 17, '{"qty": 1, "item": "Avocado Juice", "note": "", "price": 280}'),
	(138, '2026-12-25 00:20:10.732511+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 51, "name": "Avocado Juice", "price": 280, "station": "kitchen", "available": true, "from_price": 280, "from_station": "bar"}'),
	(139, '2026-12-25 00:20:10.734876+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 50, "name": "Papaya Juice", "price": 260, "station": "kitchen", "available": true, "from_price": 260, "from_station": "bar"}'),
	(140, '2026-12-25 00:20:10.74004+03', 'cashier', 'Test', 'send_kitchen', 17, '{"qty": 1, "batch": 3, "lines": 1, "stations": ["bar"], "inventory_deductions": 0}'),
	(141, '2026-12-25 00:20:10.750803+03', 'cashier', 'Test', 'add_line', 17, '{"qty": 1, "item": "Papaya Juice", "note": "new", "price": 260}'),
	(142, '2026-12-25 00:20:10.75391+03', 'cashier', 'Test', 'send_kitchen', 17, '{"qty": 1, "batch": 4, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 0}'),
	(143, '2026-12-25 00:20:10.760729+03', 'bar', 'bar', 'bar_status', 17, '{"batch": 2, "status": "preparing", "waiter_id": 1}'),
	(144, '2026-12-25 00:20:10.762329+03', 'bar', 'bar', 'bar_status', 17, '{"batch": 2, "status": "served", "waiter_id": 1}'),
	(145, '2026-12-25 00:20:10.765795+03', 'kitchen', 'kitchen', 'kitchen_status', 17, '{"batch": 1, "status": "preparing", "waiter_id": 1}'),
	(146, '2026-12-25 00:20:10.76773+03', 'kitchen', 'kitchen', 'kitchen_status', 17, '{"batch": 1, "status": "ready", "waiter_id": 1}'),
	(147, '2026-12-25 00:20:10.769835+03', 'kitchen', 'kitchen', 'kitchen_status', 17, '{"batch": 1, "status": "served", "waiter_id": 1}'),
	(148, '2026-12-25 00:20:10.908199+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(149, '2026-12-25 00:20:10.926407+03', 'cashier', 'Cashier', 'open_table', 18, '{"table": "I923", "waiter": "Abebe"}'),
	(150, '2026-12-25 00:20:10.932027+03', 'cashier', 'Cashier', 'add_line', 18, '{"qty": 2, "item": "Cheese burger", "note": "", "price": 640}');
INSERT INTO public.audit VALUES
	(151, '2026-12-25 00:20:10.93829+03', 'cashier', 'Cashier', 'send_kitchen', 18, '{"qty": 2, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 3}'),
	(152, '2026-12-25 00:20:10.964113+03', 'cashier', 'Cashier', 'add_qty', 18, '{"qty": 1, "item": "Cheese burger", "new_qty": 3}'),
	(153, '2026-12-25 00:20:10.967221+03', 'cashier', 'Cashier', 'send_kitchen', 18, '{"qty": 1, "batch": 2, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 3}'),
	(154, '2026-12-25 00:20:10.973877+03', 'cashier', 'Cashier', 'cancel_bill', 18, '{"total": 1920, "reason": "test"}'),
	(155, '2026-12-25 00:20:11.127704+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(156, '2026-12-25 00:20:11.572111+03', 'cashier', 'Cashier', 'open_table', 19, '{"table": "RA69", "waiter": "Abebe"}'),
	(157, '2026-12-25 00:20:11.574899+03', 'cashier', 'Cashier', 'open_table', 20, '{"table": "RB73", "waiter": "Abebe"}'),
	(158, '2026-12-25 00:20:11.577574+03', 'cashier', 'Cashier', 'open_table', 21, '{"table": "RC75", "waiter": "Abebe"}'),
	(159, '2026-12-25 00:20:11.73899+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(160, '2026-12-25 00:20:11.781677+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(161, '2026-12-25 00:20:11.817624+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(162, '2026-12-25 00:20:11.853385+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(163, '2026-12-25 00:20:11.896046+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 11, "name": "Abebe", "zone": "Terrace", "has_pin": true, "can_take_payment": true}'),
	(164, '2026-12-25 00:20:11.930431+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 12, "name": "Tigist", "zone": "Indoor", "has_pin": true, "can_take_payment": false}'),
	(165, '2026-12-25 00:20:12.407114+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(166, '2026-12-25 00:20:12.443573+03', 'waiter', 'Tigist', 'login', NULL, '{}'),
	(167, '2026-12-25 00:20:21.249621+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(168, '2026-12-25 00:20:21.707538+03', 'cashier', 'Cashier', 'open_table', 22, '{"table": "RA4", "waiter": "Abebe"}'),
	(169, '2026-12-25 00:20:21.711484+03', 'cashier', 'Cashier', 'open_table', 23, '{"table": "RB9", "waiter": "Abebe"}'),
	(170, '2026-12-25 00:20:21.71455+03', 'cashier', 'Cashier', 'open_table', 24, '{"table": "RC12", "waiter": "Abebe"}'),
	(171, '2026-12-25 00:20:21.898708+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(172, '2026-12-25 00:20:21.94942+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(173, '2026-12-25 00:20:21.995638+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(174, '2026-12-25 00:20:22.041873+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(175, '2026-12-25 00:20:22.095218+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 13, "name": "Abebe", "zone": "Terrace", "has_pin": true, "can_take_payment": true}'),
	(176, '2026-12-25 00:20:22.13417+03', 'admin', 'admin', 'waiter_add', NULL, '{"id": 14, "name": "Tigist", "zone": "Indoor", "has_pin": true, "can_take_payment": false}'),
	(177, '2026-12-25 00:20:22.616525+03', 'waiter', 'Abebe', 'login', NULL, '{}'),
	(178, '2026-12-25 00:20:22.651961+03', 'waiter', 'Tigist', 'login', NULL, '{}'),
	(179, '2026-12-25 00:20:22.656456+03', 'admin', 'Admin', 'supplier_add', NULL, '{"id": 8, "name": "Addis Roasters"}'),
	(180, '2026-12-25 00:20:22.65835+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 22, "name": "Coffee Beans Test", "base_unit": "g", "current_stock": 100}'),
	(181, '2026-12-25 00:20:22.661088+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 23, "name": "Fresh Milk Test", "base_unit": "ml", "current_stock": 1000}'),
	(182, '2026-12-25 00:20:22.663405+03', 'admin', 'Admin', 'ingredient_add', NULL, '{"id": 24, "name": "Bottled Water 500ml Test", "base_unit": "pcs", "current_stock": 2}'),
	(183, '2026-12-25 00:20:22.665602+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 200, "purchase_id": 4}'),
	(184, '2026-12-25 00:20:22.673363+03', 'admin', 'admin', 'item_add', NULL, '{"id": 96, "name": "Test Signature Latte Cake", "price": 200}'),
	(185, '2026-12-25 00:20:22.675355+03', 'admin', 'admin', 'item_add', NULL, '{"id": 97, "name": "Test Signature Macchiato", "price": 100}'),
	(186, '2026-12-25 00:20:22.677102+03', 'admin', 'admin', 'item_add', NULL, '{"id": 98, "name": "Test Bottled Water", "price": 50}'),
	(187, '2026-12-25 00:20:22.678908+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 97, "track_mode": "recipe"}'),
	(188, '2026-12-25 00:20:22.682562+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 96, "track_mode": "recipe"}'),
	(189, '2026-12-25 00:20:22.686311+03', 'admin', 'Admin', 'dish_recipe_set', NULL, '{"auto_86": true, "item_id": 98, "track_mode": "unit"}'),
	(190, '2026-12-25 00:20:22.990996+03', 'waiter', 'Abebe', 'waiter_open_table', 25, '{"table": "W1", "waiter": "Abebe"}'),
	(191, '2026-12-25 00:20:22.997163+03', 'waiter', 'Abebe', 'add_line', 25, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(192, '2026-12-25 00:20:23.003383+03', 'waiter', 'Abebe', 'add_line', 25, '{"qty": 1, "item": "Test Signature Macchiato", "note": "", "price": 100}'),
	(193, '2026-12-25 00:20:23.008226+03', 'waiter', 'Abebe', 'add_line', 25, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(194, '2026-12-25 00:20:23.012437+03', 'waiter', 'Abebe', 'send_kitchen', 25, '{"qty": 3, "batch": 2, "lines": 3, "stations": ["kitchen", "bar"], "inventory_deductions": 3}'),
	(195, '2026-12-25 00:20:23.028704+03', 'kitchen', 'kitchen', 'kitchen_status', 25, '{"batch": 1, "status": "preparing", "waiter_id": 13}'),
	(196, '2026-12-25 00:20:23.030739+03', 'kitchen', 'kitchen', 'kitchen_status', 25, '{"batch": 1, "status": "ready", "waiter_id": 13}'),
	(197, '2026-12-25 00:20:23.033146+03', 'bar', 'bar', 'bar_status', 25, '{"batch": 2, "status": "preparing", "waiter_id": 13}'),
	(198, '2026-12-25 00:20:23.035065+03', 'bar', 'bar', 'bar_status', 25, '{"batch": 2, "status": "ready", "waiter_id": 13}'),
	(199, '2026-12-25 00:20:23.449812+03', 'waiter', 'Abebe', 'waiter_ack', 25, '{"batch": 2, "station": "bar", "ticket_id": 44}'),
	(200, '2026-12-25 00:20:23.453118+03', 'waiter', 'Abebe', 'waiter_pickup', 25, '{"batch": 2, "station": "bar", "ticket_id": 44}');
INSERT INTO public.audit VALUES
	(201, '2026-12-25 00:20:23.464935+03', 'waiter', 'Abebe', 'pay', 25, '{"role": "waiter", "total": 350, "change": 150, "method": "cash", "tendered": 500, "entered_by": "Abebe", "receipt_no": 1, "collected_by": "Abebe"}'),
	(202, '2026-12-25 00:20:23.48471+03', 'waiter', 'Abebe', 'waiter_open_table', 26, '{"table": "W2", "waiter": "Abebe"}'),
	(203, '2026-12-25 00:20:23.486702+03', 'waiter', 'Abebe', 'waiter_open_table', 27, '{"table": "W3", "waiter": "Abebe"}'),
	(204, '2026-12-25 00:20:23.490849+03', 'waiter', 'Abebe', 'add_line', 26, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(205, '2026-12-25 00:20:23.49635+03', 'waiter', 'Abebe', 'add_line', 27, '{"qty": 1, "item": "Test Bottled Water", "note": "", "price": 50}'),
	(206, '2026-12-25 00:20:23.500674+03', 'waiter', 'Abebe', 'send_kitchen', 26, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["bar"], "inventory_deductions": 1}'),
	(207, '2026-12-25 00:20:23.514047+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 240, "purchase_id": 5}'),
	(208, '2026-12-25 00:20:23.521075+03', 'admin', 'admin', 'item_edit', NULL, '{"id": 98, "name": "Test Bottled Water", "price": 50, "station": "bar", "available": false, "from_price": 50, "from_station": "bar"}'),
	(209, '2026-12-25 00:20:23.523006+03', 'admin', 'Admin', 'purchase_receive', NULL, '{"lines": 1, "total_cost": 240, "purchase_id": 6}'),
	(210, '2026-12-25 00:20:23.532675+03', 'waiter', 'Abebe', 'waiter_open_table', 28, '{"table": "W4", "waiter": "Abebe"}'),
	(211, '2026-12-25 00:20:23.53673+03', 'waiter', 'Abebe', 'add_line', 28, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(212, '2026-12-25 00:20:23.542529+03', 'waiter', 'Abebe', 'void_line', 28, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Changed mind", "inventory": {"action": "none"}}'),
	(213, '2026-12-25 00:20:23.549068+03', 'waiter', 'Abebe', 'add_line', 28, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(214, '2026-12-25 00:20:23.552867+03', 'waiter', 'Abebe', 'send_kitchen', 28, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 1}'),
	(215, '2026-12-25 00:20:23.562486+03', 'waiter', 'Abebe', 'void_line', 28, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Customer left", "inventory": {"wasted": [], "returned": [{"qty_delta": 50, "balance_after": 228, "ingredient_id": 22}]}}'),
	(216, '2026-12-25 00:20:23.570629+03', 'waiter', 'Abebe', 'waiter_open_table', 29, '{"table": "W5", "waiter": "Abebe"}'),
	(217, '2026-12-25 00:20:23.574133+03', 'waiter', 'Abebe', 'add_line', 29, '{"qty": 1, "item": "Test Signature Latte Cake", "note": "", "price": 200}'),
	(218, '2026-12-25 00:20:23.577719+03', 'waiter', 'Abebe', 'send_kitchen', 29, '{"qty": 1, "batch": 1, "lines": 1, "stations": ["kitchen"], "inventory_deductions": 1}'),
	(219, '2026-12-25 00:20:23.583501+03', 'kitchen', 'kitchen', 'kitchen_status', 29, '{"batch": 1, "status": "preparing", "waiter_id": 13}'),
	(220, '2026-12-25 00:20:23.587833+03', 'waiter', 'Abebe', 'void_line', 29, '{"qty": 1, "item": "Test Signature Latte Cake", "amount": 200, "reason": "Burnt", "inventory": {"wasted": [{"est_cost": 41.67, "wasted_qty": 50, "ingredient_id": 22}], "returned": []}}'),
	(221, '2026-12-25 00:20:23.59361+03', 'admin', 'Admin', 'inventory_spoilage', NULL, '{"name": "Fresh Milk Test", "reason": "Expired carton", "qty_delta": -50, "balance_after": 800, "ingredient_id": 23}'),
	(222, '2026-12-25 00:20:23.595909+03', 'admin', 'Admin', 'stock_count', NULL, '{"name": "Fresh Milk Test", "counted": 790, "expected": 800, "variance": -10, "ingredient_id": 23}'),
	(223, '2026-12-25 00:20:32.935776+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(224, '2026-12-25 00:20:33.38622+03', 'cashier', 'Cashier', 'open_table', 30, '{"table": "RA82", "waiter": "Abebe"}'),
	(225, '2026-12-25 00:20:33.389909+03', 'cashier', 'Cashier', 'open_table', 31, '{"table": "RB87", "waiter": "Abebe"}'),
	(226, '2026-12-25 00:20:33.393017+03', 'cashier', 'Cashier', 'open_table', 32, '{"table": "RC90", "waiter": "Abebe"}'),
	(227, '2026-12-25 00:20:43.436251+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(228, '2026-12-25 00:20:43.481388+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(229, '2026-12-25 00:20:43.489272+03', 'cashier', 'Test', 'open_table', 33, '{"table": "RA86", "waiter": "Abebe"}'),
	(230, '2026-12-25 00:20:43.492741+03', 'cashier', 'Test', 'open_table', 34, '{"table": "RB90", "waiter": "Abebe"}'),
	(231, '2026-12-25 00:20:43.496256+03', 'cashier', 'Test', 'open_table', 35, '{"table": "RC93", "waiter": "Abebe"}'),
	(232, '2026-12-25 00:20:43.54236+03', 'cashier', 'Test', 'open_table', 36, '{"table": "RN41", "waiter": "Abebe"}'),
	(233, '2026-12-25 00:20:43.569757+03', 'cashier', 'Test', 'cancel_bill', 33, '{"total": 0, "reason": "test"}'),
	(234, '2026-12-25 00:20:43.572296+03', 'cashier', 'Test', 'cancel_bill', 34, '{"total": 0, "reason": "test"}'),
	(235, '2026-12-25 00:20:43.575169+03', 'cashier', 'Test', 'cancel_bill', 35, '{"total": 0, "reason": "test"}'),
	(236, '2026-12-25 00:20:43.577515+03', 'cashier', 'Test', 'cancel_bill', 36, '{"total": 0, "reason": "test"}'),
	(237, '2026-12-25 00:20:50.054301+03', 'cashier', 'Test', 'login', NULL, '{}'),
	(238, '2026-12-25 00:20:50.096547+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(239, '2026-12-25 00:20:50.10451+03', 'cashier', 'Test', 'open_table', 37, '{"table": "RA1", "waiter": "Abebe"}'),
	(240, '2026-12-25 00:20:50.107644+03', 'cashier', 'Test', 'open_table', 38, '{"table": "RB5", "waiter": "Abebe"}'),
	(241, '2026-12-25 00:20:50.11035+03', 'cashier', 'Test', 'open_table', 39, '{"table": "RC8", "waiter": "Abebe"}'),
	(242, '2026-12-25 00:20:50.159059+03', 'cashier', 'Test', 'open_table', 40, '{"table": "RN57", "waiter": "Abebe"}'),
	(243, '2026-12-25 00:20:50.186158+03', 'cashier', 'Test', 'cancel_bill', 37, '{"total": 0, "reason": "test"}'),
	(244, '2026-12-25 00:20:50.189011+03', 'cashier', 'Test', 'cancel_bill', 38, '{"total": 0, "reason": "test"}'),
	(245, '2026-12-25 00:20:50.191673+03', 'cashier', 'Test', 'cancel_bill', 39, '{"total": 0, "reason": "test"}'),
	(246, '2026-12-25 00:20:50.194369+03', 'cashier', 'Test', 'cancel_bill', 40, '{"total": 0, "reason": "test"}'),
	(247, '2026-12-25 02:12:48.622269+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(248, '2026-12-25 02:12:48.665107+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(249, '2026-12-25 02:12:48.704665+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(250, '2026-12-25 02:12:48.744303+03', 'cashier', 'Cashier', 'login', NULL, '{}');
INSERT INTO public.audit VALUES
	(251, '2026-12-25 02:14:10.587089+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(252, '2026-12-25 02:14:23.364073+03', 'cashier', 'Cashier', 'open_table', 41, '{"table": "1", "waiter": "Abebe"}'),
	(253, '2026-12-25 02:27:33.222923+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(254, '2026-12-25 02:27:35.829204+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(255, '2026-12-25 02:27:38.445978+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(256, '2026-12-25 02:27:42.028332+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(257, '2026-12-25 02:28:37.516061+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(258, '2026-12-25 02:28:40.146264+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(259, '2026-12-25 02:28:42.795149+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(260, '2026-12-25 02:28:46.446727+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(261, '2026-12-25 02:42:25.880295+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(262, '2026-12-25 02:42:28.392483+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(263, '2026-12-25 02:42:30.893497+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(264, '2026-12-25 02:42:34.310872+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(265, '2026-12-25 02:43:40.045077+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(266, '2026-12-25 02:43:42.557563+03', 'bar', 'Bar', 'login', NULL, '{}'),
	(267, '2026-12-25 02:43:45.077312+03', 'cashier', 'Cashier', 'login', NULL, '{}'),
	(268, '2026-12-25 02:43:48.474477+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(269, '2026-12-25 07:49:14.711498+03', 'admin', 'Admin', 'login', NULL, '{}'),
	(270, '2026-12-25 07:49:14.753351+03', 'kitchen', 'Kitchen', 'login', NULL, '{}'),
	(271, '2026-12-25 07:49:14.792464+03', 'bar', 'Bar', 'login', NULL, '{}');


--
-- Data for Name: cashiers; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.cashiers VALUES
	(1, 'Cashier', 'scrypt$16384$8$1$20c3b35f4bca0ec8e9074e94ad80c2f8$4e96d7bb977554238f3ea35f70e8a685c9297af7c750921debe29172a97aeb57', true, '2026-12-24 23:49:01.670729+03'),
	(3, 'Test', 'scrypt$16384$8$1$20c3b35f4bca0ec8e9074e94ad80c2f8$4e96d7bb977554238f3ea35f70e8a685c9297af7c750921debe29172a97aeb57', true, '2026-12-24 23:49:09.612676+03');


--
-- Data for Name: dish_recipes; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.dish_recipes VALUES
	(130, 1, 27, 180.0000, 0.0500, ''),
	(131, 1, 28, 1.0000, 0.0000, ''),
	(132, 1, 29, 2.0000, 0.0000, ''),
	(133, 2, 27, 150.0000, 0.0500, ''),
	(134, 2, 28, 1.0000, 0.0000, ''),
	(135, 2, 29, 1.0000, 0.0000, ''),
	(136, 3, 27, 130.0000, 0.0500, ''),
	(137, 3, 28, 1.0000, 0.0000, ''),
	(138, 3, 29, 1.0000, 0.0000, ''),
	(139, 12, 33, 260.0000, 0.0400, ''),
	(140, 12, 29, 3.0000, 0.0000, ''),
	(141, 49, 32, 220.0000, 0.1000, ''),
	(142, 48, 32, 120.0000, 0.0800, ''),
	(151, 72, 25, 18.0000, 0.0500, ''),
	(152, 72, 26, 60.0000, 0.0400, ''),
	(153, 73, 25, 18.0000, 0.0500, ''),
	(154, 73, 26, 60.0000, 0.0400, '');


--
-- Data for Name: ingredients; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.ingredients VALUES
	(25, 'Ethiopian Espresso Beans', '', '', 'Coffee', 'g', 'kg', 1000.0000, 3200.0000, 800.0000, 0.950000, 9, '', false, true, '2026-12-25 00:20:23.856754+03', '2026-12-25 00:20:23.856754+03'),
	(26, 'Whole Fresh Milk', '', '', 'Dairy', 'ml', 'L', 1000.0000, 6500.0000, 3000.0000, 0.085000, 10, '', false, true, '2026-12-25 00:20:23.858551+03', '2026-12-25 00:20:23.858551+03'),
	(27, 'Prime Beef Patty', '', '', 'Protein', 'g', 'kg', 1000.0000, 4800.0000, 1500.0000, 0.720000, 10, '', false, true, '2026-12-25 00:20:23.85972+03', '2026-12-25 00:20:23.85972+03'),
	(28, 'Brioche Burger Bun', '', '', 'Bakery', 'pcs', 'pack', 12.0000, 34.0000, 10.0000, 28.000000, 10, '', false, true, '2026-12-25 00:20:23.860845+03', '2026-12-25 00:20:23.860845+03'),
	(29, 'Cheddar Cheese Slice', '', '', 'Dairy', 'pcs', 'pack', 24.0000, 48.0000, 12.0000, 24.000000, 10, '', false, true, '2026-12-25 00:20:23.861871+03', '2026-12-25 00:20:23.861871+03'),
	(30, 'Bottled Water 1L', '', '', 'Beverages', 'pcs', 'pack', 12.0000, 4.0000, 10.0000, 26.000000, 11, '', true, true, '2026-12-25 00:20:23.86297+03', '2026-12-25 00:20:23.86297+03'),
	(31, 'Bottled Water 0.5L', '', '', 'Beverages', 'pcs', 'pack', 12.0000, 22.0000, 8.0000, 18.000000, 11, '', true, true, '2026-12-25 00:20:23.864162+03', '2026-12-25 00:20:23.864162+03'),
	(32, 'Fresh Mango Pulp', '', '', 'Produce', 'g', 'kg', 1000.0000, 900.0000, 1500.0000, 0.220000, 11, '', false, true, '2026-12-25 00:20:23.865172+03', '2026-12-25 00:20:23.865172+03'),
	(33, 'Pizza Dough Flour', '', '', 'Bakery', 'g', 'kg', 1000.0000, 8500.0000, 2000.0000, 0.110000, 10, '', false, true, '2026-12-25 00:20:23.866068+03', '2026-12-25 00:20:23.866068+03');


--
-- Data for Name: inventory_movements; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.inventory_movements VALUES
	(73, 25, 'manual_adjustment', 3200.0000, 0.950000, 3200.0000, 'opening_stock', 25, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.857556+03'),
	(74, 26, 'manual_adjustment', 6500.0000, 0.085000, 6500.0000, 'opening_stock', 26, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.859043+03'),
	(75, 27, 'manual_adjustment', 4800.0000, 0.720000, 4800.0000, 'opening_stock', 27, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.860214+03'),
	(76, 28, 'manual_adjustment', 34.0000, 28.000000, 34.0000, 'opening_stock', 28, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.861293+03'),
	(77, 29, 'manual_adjustment', 48.0000, 24.000000, 48.0000, 'opening_stock', 29, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.862319+03'),
	(78, 30, 'manual_adjustment', 4.0000, 26.000000, 4.0000, 'opening_stock', 30, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.863465+03'),
	(79, 31, 'manual_adjustment', 22.0000, 18.000000, 22.0000, 'opening_stock', 31, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.864601+03'),
	(80, 32, 'manual_adjustment', 900.0000, 0.220000, 900.0000, 'opening_stock', 32, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.865559+03'),
	(81, 33, 'manual_adjustment', 8500.0000, 0.110000, 8500.0000, 'opening_stock', 33, 'Opening stock balance', 'admin', 'Seed', '2026-12-25 00:20:23.866431+03');


--
-- Data for Name: items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.items VALUES
	(46, 7, 'Juusii Makaa Chokoleeti', 'ቸኮሌት ሼክ ጁስ', 'Chocolate Shake Juice', '', 450, 'dishes/46-chocolate-shake-juice.jpg', '', false, true, 460, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(47, 7, 'IstiroobeeriJuusii', 'እስትሮበሪ ሼክ ጁስ', 'Strawberry Shake Juice', '', 340, 'dishes/47-strawberry-shake-juice.jpg', '', false, true, 470, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(48, 7, 'Ispeerii Juusii', 'እስፕሪስ', 'Sprees Juice', '', 300, 'dishes/48-spris-juice.jpg', '', false, true, 480, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 5),
	(49, 7, 'Juusii Maangoo', 'ማንጎ ጁስ', 'Mango Juice', '', 320, 'dishes/49-mango-juice.jpg', '', false, true, 490, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 5),
	(50, 7, 'Juusii Pappayya', 'ፓፓያ ጁስ', 'Papaya Juice', '', 260, 'dishes/50-papaya-juice.jpg', '', false, true, 500, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(51, 7, 'Juusii Avokaado', 'አቩካዶ ጁስ', 'Avocado Juice', '', 280, 'dishes/51-avocado-juice.jpg', '', false, true, 510, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(52, 8, 'Faxiraa Ispeeshaalii', 'ስፔሻልፈጢራ', 'specialfetira', '', 380, 'dishes/52-special-fetira.jpg', '', false, true, 520, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(53, 8, 'Killee Silsii', 'እንቁላልስልስ', 'Egg souse', '', 360, 'dishes/53-egg-souse.jpg', '', false, true, 530, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(54, 8, 'Ispeeshalii Cacabsaa', 'ስፔሻልጨጨብሳ', 'specialchechebsa', '', 360, 'dishes/54-special-chechebsa.jpg', '', false, true, 540, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(55, 8, 'Firfiri Killee', 'እንቁላልፍርፍረ', 'Egg firer', '', 320, 'dishes/55-egg-firfir.jpg', '', false, true, 550, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(56, 8, 'Caccabsaa Dhadhaan', 'ጨጨብሳበቂቤ', 'chechebsa with butter', '', 310, 'dishes/56-chechebsa-with-butter.jpg', '', false, true, 560, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(57, 8, 'Faxiraa', 'ፈጢራበማር', 'Fetira', '', 340, 'dishes/57-fetira-honey.jpg', '', false, true, 570, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(58, 8, 'Caccabsaa', 'ጨጨብሳ', 'chechebsa', '', 290, 'dishes/58-chechebsa.jpg', '', false, true, 580, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(59, 8, 'Firfirii Biddeenii', 'እንጀራ ፍርፍር', 'Firfer', '', 290, 'dishes/59-injera-firfir.jpg', '', false, true, 590, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(60, 8, 'Saandiwiichii Killeen', 'እንቁላል ሳንዱች', 'Egg sandwich', '', 390, 'dishes/60-egg-sandwich.jpg', '', false, true, 600, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(18, 3, 'PiizaaKuduraa', 'አትክልት ፒዛ', 'Vegetable pizza', 'Tomto souse, fried vegetable, garlic, oregano', 760, 'dishes/18-vegetable-pizza.jpg', '', false, true, 180, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(19, 4, 'Bonboliinoo', 'ቦንቦሊኖ', 'Doughnut', '', 90, 'dishes/19-bombolino.jpg', '', false, true, 190, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(20, 4, 'Doonaatii', 'ዶናት', 'doughnut', '', 120, 'dishes/20-doughnut.jpg', '', false, true, 200, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(21, 4, 'KeekiiMuramaa', 'ተቆራጭ', 'Dry cake', '', 120, 'dishes/21-dry-cake.jpg', '', false, true, 210, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(22, 4, 'KeekiiKireemi', 'ክሬምኬክ', 'Tart', '', 200, 'dishes/22-cream-cake-tart.jpg', '', false, true, 220, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(23, 4, 'Chokoleetii', 'ቸኮሌትኬክ', 'chekolet', '', 240, 'dishes/23-chocolate-cake.jpg', '', false, true, 230, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(24, 4, 'KeekiiKarameellaa', 'ካራሜልኬክ', 'caramel', '', 240, 'dishes/24-caramel-cake.jpg', '', false, true, 240, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(25, 4, 'KeekiiIstiroobarii', 'እስትሮብሪኬክ', 'strawberry', '', 240, 'dishes/25-strawberry-cake.jpg', '', false, true, 250, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(28, 4, 'Tortaa', 'ቶርታ 11/2ኪ.ግ', 'Torta11/2kg', '', 2400, 'dishes/28-torta-1-5kg.jpg', '', false, true, 280, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(29, 4, 'Tortaa 2kg', 'ቶርታ 2 ኪግ', 'Torta 2kg', '', 3600, 'dishes/29-torta-2kg.jpg', '', false, true, 290, 'Doc printed 360 (typo); set to 3600 on owner instruction. Please confirm.', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(30, 5, 'Nigusuu', 'ንጉስ / ስንቅ', 'Nigus', '', 150, 'dishes/30-nigus-malt.jpg', '', false, true, 300, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(31, 5, 'Lallaafaa', 'ለስላሳ', 'Soft drinks', '', 110, 'dishes/31-soft-drinks.jpg', '', false, true, 310, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(32, 5, 'Bishaan 1L', 'ውሃ1ሊ', 'Water1L', '', 70, 'dishes/32-water-1l.jpg', '', false, true, 320, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'unit', 30, true, 5),
	(33, 5, 'Bishaan', 'ው1/2ሊ', 'Water1/2L', '', 60, 'dishes/33-water-half-l.jpg', '', false, true, 330, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'unit', 31, true, 6),
	(34, 6, 'Chiizii', 'ቺዝ', 'cheese', '', 180, 'dishes/34-extra-cheese.jpg', '', false, true, 340, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(35, 6, 'Bargarii fi Piizaa', 'የበርገር/የፒዛ', 'Takeaway container - burger/pizza', '', 50, 'dishes/35-takeaway-burger-pizza.jpg', '', false, true, 350, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(36, 6, 'Mayoonizi', 'ማዮናይዝ', 'Mayonnaise', '', 100, 'dishes/36-mayonnaise.jpg', '', false, true, 360, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(37, 6, 'WaanHo’aa', 'የትኩስነገር', 'Takeaway container - hot thing', '', 20, 'dishes/37-takeaway-hot-cup.jpg', '', false, true, 370, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(38, 6, 'Damma', 'ማር', 'honey', '', 70, 'dishes/38-honey.jpg', '', false, true, 380, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(39, 6, 'kanJuusii', 'የጁስቴካዌ', 'Takeaway container - juice', '', 20, 'dishes/39-takeaway-juice-cup.jpg', '', false, true, 390, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(40, 6, 'Daabboo', 'ዳቦ', 'Bread', '', 50, 'dishes/40-bread-dabo.jpg', '', false, true, 400, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(41, 6, 'Biddeen', 'እንጀራ', 'Enjera', '', 50, 'dishes/41-enjera.jpg', '', false, true, 410, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(42, 7, 'JuusiiMakaaIspeeshalii', 'ስፔሻልሼክጁስ', 'special Shake Juice', '', 380, 'dishes/42-special-shake-juice.jpg', '', false, true, 420, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(43, 7, 'JuusiiMakaaISmuzii', 'ስሙዚ ሼክ ጁስ', 'Smuzi Shake Juice', '', 330, 'dishes/43-smoothie-shake-juice.jpg', '', false, true, 430, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(44, 7, 'JuusiiMakaa', 'ሚክስድ ሼክ ጁስ', 'Mixed Shake Juice', '', 350, 'dishes/44-mixed-shake-juice.jpg', '', false, true, 440, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(45, 7, 'Juusii Makaa Mi’aawwa', 'ስዊትሼክጁስ', 'Sweet Shake Juice', '', 330, 'dishes/45-sweet-shake-juice.jpg', '', false, true, 450, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(61, 8, 'Killeen Avokaado', 'እንቁላል በአቩካዶ', 'egg with avocado', '', 320, 'dishes/61-egg-with-avocado.jpg', '', false, true, 610, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(62, 9, 'Xibsii', 'ጥብስ', 'Tibes', '', 480, 'dishes/62-tibs.jpg', '', false, true, 620, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(63, 9, 'FirfiriiQoonxaan', 'ቋንጣ ፍርፍር', 'Kuantafirfer', '', 460, 'dishes/63-quanta-firfir.jpg', '', false, true, 630, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(64, 9, 'FirfiriiFooniin', 'ስጋ ፍርፍር', 'sigafirfer', '', 540, 'dishes/64-siga-firfir.jpg', '', false, true, 640, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(11, 2, 'Chiipsii', 'ችፕስ', 'Chips', '', 320, 'dishes/11-chips.jpg', '', false, true, 110, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(12, 3, 'Piizaa Ispeeshaalii', 'እስፔሻል ፒዛ', 'Special pizza', 'Tomato souse, Mozzarella cheeses, meet, tuna, vegetables, Olive, egg', 940, 'dishes/12-special-pizza.jpg', '', false, true, 120, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 4),
	(13, 3, 'Tuunaa Chiis Pizaadhan', 'ቱና በቺዝ ፒዛ', 'Tuna by cheese pizza', 'Tomato souse, Mozzarella cheeses, tuna, vegetables, Olive, garlic, oregano', 840, 'dishes/13-tuna-cheese-pizza.jpg', '', false, true, 130, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(1, 1, 'Bargaarii Ispeshalii Baarkoot', 'ባርኮት እስፔሻል በርገር', 'Barkot special burger', 'double Meet, Mayonnaise, Cheeses, Ham, egg, vegetables, with Chips', 880, 'dishes/1-barkot-special-burger.jpg', '', false, true, 10, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 5),
	(2, 1, 'Bargaarii Ispeeshaalii', 'እስፔሻል  በርገር', 'Special burger', 'Meet, Cheeses, Mayonnaise, Ham, egg, vegetables, with Chips', 750, 'dishes/2-special-burger.jpg', '', false, true, 20, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 5);
INSERT INTO public.items VALUES
	(3, 1, 'Bargaarii chiizi', 'ቺዝበርገር', 'Cheese burger', 'Beef, Mayonnaise, Cheeses, egg, vegetables, with Chips', 640, 'dishes/3-cheese-burger.jpg', '', false, true, 30, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'recipe', NULL, true, 5),
	(4, 1, 'Bargaarii Biifi', 'ቢፍበርገር', 'Biff burger', 'Beef, Mayonnaise, egg, vegetables, with Chips', 560, 'dishes/4-beef-burger.jpg', '', false, true, 40, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(5, 1, 'Roolii Foonii', 'ስጋ ሮል', 'Meet roll', 'fried meet, Pita, vegetables', 550, 'dishes/5-meat-roll.jpg', '', false, true, 50, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(14, 3, 'PiizaaBiifii', 'ቢፍ ፒዛ', 'Biff pizza', 'Tomato souse, Mozzarella cheeses, Onion, garlic, oregano', 860, 'dishes/14-beef-pizza.jpg', '', false, true, 140, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(15, 3, 'PiizaaMaggaarrat', 'ማርጋሪታ ፒዛ', 'Margarita pizza', 'Tomato souse, Mozzarella cheeses, Tomato, Olive, oregano', 820, 'dishes/15-margherita-pizza.jpg', '', false, true, 150, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(16, 3, 'ChiisPiizaaKuduraan', 'አትክልት በቺዝ ፒዛ', 'Vegetable by cheese pizza', 'Tomato souse, Mozzarella cheeses, vegetable, Olive, oregano', 820, 'dishes/16-vegetable-cheese-pizza.jpg', '', false, true, 160, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(6, 1, 'Roolii Tuunaa', 'ቱና ሮል', 'Tuna roll', 'Pita, tuna, vegetables', 580, 'dishes/6-tuna-roll.jpg', '', false, true, 60, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(7, 1, 'Roolii Kuduraa', 'አትክልት ሮል', 'vegetables roll', 'Pita, vegetables', 520, 'dishes/7-vegetable-roll.jpg', '', false, true, 70, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(8, 2, 'Saandiwiichii kilebii', 'ክለብ ሳንዱች', 'Club sandwich', 'Meet, Mayonnaise, onion, egg, Chil, with Chips', 880, 'dishes/8-club-sandwich.jpg', '', false, true, 80, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(9, 2, 'Sandiwichii Tuunaa', 'ቱና ሳንዱች', 'Tuna sandwich', 'Tuna, Mayonnaise with Chips', 540, 'dishes/9-tuna-sandwich.jpg', '', false, true, 90, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(10, 2, 'Sandiwiichii Kuduraa', 'አትክልት ሳንዱች', 'Vegetable sandwich', 'Vegetables, with Chips', 460, 'dishes/10-vegetable-sandwich.jpg', '', false, true, 100, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(17, 3, 'TuunaaPiizaaKuduraan', 'አትክልት ፒዛ በቱና', 'Vegetable by Tuna pizza', 'Tomato souse, tuna, friedvegetable, oregano', 840, 'dishes/17-vegetable-tuna-pizza.jpg', '', false, true, 170, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(26, 4, 'Baqilaavaa', 'ባቅላቫ', 'Baklava', '', 240, 'dishes/26-baklava.jpg', '', false, true, 260, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(27, 4, 'Tortaa 1kg', 'ቶርታ 1ኪግ', 'Torta 1kg', '', 1800, 'dishes/27-torta-1kg.jpg', '', false, true, 270, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(65, 9, 'PaastaaFooniin', 'ፓስታ በስጋ', 'Pasta by Meat', '', 440, 'dishes/65-pasta-by-meat.jpg', '', false, true, 650, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(66, 9, 'KilleeFooniin', 'እንቁላል በስጋ', 'Egg by meat', '', 440, 'dishes/66-egg-by-meat.jpg', '', false, true, 660, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(67, 10, 'Tagaabinoo', 'ተጋቢኖ', 'Tegabino', '', 340, 'dishes/67-tegabino.jpg', '', false, true, 670, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(68, 10, 'Shiroo', 'ሽሮ', 'Shiro', '', 290, 'dishes/68-shiro.jpg', '', false, true, 680, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(69, 10, 'Paastaasugoon', 'ፓስታበ ሱጎ', 'Pasta by sauce', '', 340, 'dishes/69-pasta-by-sauce.jpg', '', false, true, 690, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(70, 10, 'PaastaKuduraan', 'ፓስታ በአትክልት', 'Pasta by Vegetable', '', 380, 'dishes/70-pasta-by-vegetable.jpg', '', false, true, 700, '', '2026-12-24 23:49:01.519703+03', true, 'kitchen', 'none', NULL, true, 5),
	(71, 10, 'PaastaKuduraankilleen', 'ፓስታ በአትክልት በእንቁላል', 'Pasta by Vegetable with Egg', '', 420, 'dishes/71-pasta-by-vegetable-egg.jpg', '', false, true, 710, '', '2026-12-24 23:49:01.519703+03', false, 'kitchen', 'none', NULL, true, 5),
	(72, 11, 'MakaayittooDabilii', 'ደብል ማኪያቶ', 'DoubleMacchiato', '', 240, 'dishes/72-double-macchiato.jpg', '', false, true, 720, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'recipe', NULL, true, 8),
	(73, 11, 'Makaayitoo', 'ማኪያቶ', 'Macchiato', '', 130, 'dishes/73-macchiato.jpg', '', false, true, 730, '', '2026-12-24 23:49:01.519703+03', false, 'bar', 'recipe', NULL, true, 8),
	(74, 11, 'ShayiiIspeeshaalii', 'እስፔሻል ሻይ', 'special tea', '', 220, 'dishes/74-special-tea.jpg', '', false, true, 740, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(75, 11, 'Kaappichoonii', 'ካፑቹኖ', 'Capuchino', '', 220, 'dishes/75-cappuccino.jpg', '', false, true, 750, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(76, 11, 'ShayiiFuduraan', 'ፍራፍሬ ሻይ', 'Fruits tea', '', 160, 'dishes/76-fruits-tea.jpg', '', false, true, 760, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(77, 11, 'Lawuzii', 'ለውዝ', 'Nut', '', 140, 'dishes/77-nut-lewz.jpg', '', false, true, 770, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(78, 11, 'Aannan', 'ውተት', 'Milk', '', 140, 'dishes/78-milk.jpg', '', false, true, 780, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(79, 11, 'AannaniiLawuziin', 'ውተት በለውዝ', 'Kesher by Nut', '', 180, 'dishes/79-milk-by-nut.jpg', '', false, true, 790, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(80, 11, 'QaashiraLawuziin', 'ቀሽር በለውዝ', 'Kesher by Nut', '', 150, 'dishes/80-kesher-by-nut.jpg', '', false, true, 800, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(81, 11, 'Ispireesii', 'እስፕሪስ', 'Sprees', '', 90, 'dishes/81-spris-hot-drink.jpg', '', false, true, 810, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(82, 11, 'Buna', 'ቡና', 'Coffee', '', 90, 'dishes/82-coffee-buna.jpg', '', false, true, 820, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(83, 11, 'ShayiiXoosanyii', 'ጦስኝ ሻይ', 'Thyme tea', '', 90, 'dishes/83-thyme-tea.jpg', '', false, true, 830, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(84, 11, 'Shayiiqaashiraa', 'ቀሽር ሻይ', 'Kesher tea', '', 90, 'dishes/84-kesher-tea.jpg', '', false, true, 840, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(85, 11, 'ShayiiLoomii', 'ሎሚ ሻይ', 'Lemon Tea', '', 90, 'dishes/85-lemon-tea.jpg', '', false, true, 850, '', '2026-12-24 23:49:01.519703+03', true, 'bar', 'none', NULL, true, 5),
	(86, 11, 'Shayii', 'ሻይ', 'Tea', '', 50, 'dishes/86-black-tea.jpg', '', false, true, 860, '', '2026-12-24 23:49:01.519703+03', false, 'bar', 'none', NULL, true, 5);


--
-- Data for Name: kitchen_items; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: kitchen_tickets; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: order_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: orders; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.orders VALUES
	(41, '1', 'open', 1, 'Abebe', 'Cashier', '2026-12-25 02:14:23.363116+03', 0, '', NULL, '', NULL, NULL, NULL, NULL, NULL, NULL, '', NULL, NULL, NULL, '', 1, '', NULL, '', 'cashier', '');


--
-- Data for Name: print_menu; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchase_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchases; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: qr_design; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: rate_hits; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: revoked_sessions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sections; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sections VALUES
	(1, 'burger', 'Bargaarii', 'በርገር', 'Burger', 10, true, true),
	(2, 'sandwich', 'Saandiwiichii', 'ሳንዱች', 'Sandwich', 20, true, true),
	(3, 'pizza', 'Piizaa', 'ፒዛ', 'Pizza', 30, true, true),
	(4, 'cake', 'keekii', 'ኬክ', 'Cake', 40, true, true),
	(5, 'drinks', 'Bishaanif Dhgaati Lallafaa', 'ውሃእና ለስላሳ መጠጦች', 'Water and soft drinks', 50, true, true),
	(6, 'addons', 'Dabalata', 'ጭማሪ', 'Add-ons', 60, true, true),
	(7, 'juice', 'Juusii', 'ጁስ', 'Juice', 70, true, true),
	(8, 'breakfast', 'Ciree', 'ቁርስ', 'Breakfast', 80, true, true),
	(9, 'meat', 'NyaataSoomaa', 'የፍስክ ምግብ', 'Meat foods', 90, true, true),
	(10, 'fasting', 'NyaataHinSoomamnee', 'የፆም ምግብ', 'Fasting foods', 100, true, true),
	(11, 'hot', 'DhugaatiHo''aa', 'ትኩስነገር', 'Hot drinks', 110, true, true);


--
-- Data for Name: settings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.settings VALUES
	('app', '{}', '2026-12-24 23:49:01.519703+03'),
	('kitchen_v', '113', '2026-12-25 00:20:23.583694+03'),
	('menu_v', '118', '2026-12-25 00:20:23.59696+03'),
	('admin_auth', '{"hash": "scrypt$16384$8$1$32e0be42841b3d454484a4c99edefd68$1f6b5bf9db281f95d5fd1b9791db9250f49742d8d3dccd3009db1cee1b5abe6c"}', '2026-12-24 23:49:01.574201+03'),
	('kitchen_auth', '{"hash": "scrypt$16384$8$1$20c3b35f4bca0ec8e9074e94ad80c2f8$4e96d7bb977554238f3ea35f70e8a685c9297af7c750921debe29172a97aeb57"}', '2026-12-24 23:49:01.607371+03'),
	('bar_auth', '{"hash": "scrypt$16384$8$1$20c3b35f4bca0ec8e9074e94ad80c2f8$4e96d7bb977554238f3ea35f70e8a685c9297af7c750921debe29172a97aeb57"}', '2026-12-24 23:49:01.639394+03'),
	('bills_v', '271', '2026-12-25 02:14:23.364576+03'),
	('waiter_v', '33', '2026-12-25 00:20:23.453309+03');


--
-- Data for Name: stock_counts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: suppliers; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.suppliers VALUES
	(9, 'Yirgacheffe Roasters', '0911223344', 'Daily roasted Ethiopian Arabica', true, '2026-12-25 00:20:23.853523+03', '2026-12-25 00:20:23.853523+03'),
	(10, 'Bole Fresh Meats & Dairy', '0911556677', 'Beef patties, cheese, milk', true, '2026-12-25 00:20:23.854683+03', '2026-12-25 00:20:23.854683+03'),
	(11, 'Addis Beverages Dist.', '0911889900', 'Bottled water & soft drinks', true, '2026-12-25 00:20:23.855454+03', '2026-12-25 00:20:23.855454+03');


--
-- Data for Name: tables; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.tables VALUES
	(1, '1', NULL, '', true, 10),
	(2, '2', NULL, '', true, 20),
	(3, '3', NULL, '', true, 30),
	(4, '4', NULL, '', true, 40),
	(5, '5', NULL, '', true, 50),
	(6, '6', NULL, '', true, 60),
	(7, '7', NULL, '', true, 70),
	(8, '8', NULL, '', true, 80),
	(9, '9', NULL, '', true, 90),
	(10, '10', NULL, '', true, 100),
	(11, '11', NULL, '', true, 110),
	(12, '12', NULL, '', true, 120);


--
-- Data for Name: uploads; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: waiters; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.waiters VALUES
	(3, 'Waiter 3', true, NULL, '', true, '2026-12-24 23:59:03.049913+03'),
	(4, 'Waiter 4', true, NULL, '', true, '2026-12-24 23:59:03.049913+03'),
	(1, 'Abebe', true, 'scrypt$16384$8$1$a37f2f4d79e224a8b328435b73600b37$9116f36bf40b7c27aa28cb52c680cddf47a9702e9bd6ab4993ec522d9fe8bca6', 'Main Hall', true, '2026-12-24 23:59:03.049913+03'),
	(2, 'Tigist', true, 'scrypt$16384$8$1$093fc897d20e1a47887ed0100b572fdd$a544193431cd7184636c7dbd67469370cd4b0bbfa26a3379954f88c64dce29d6', 'Terrace', false, '2026-12-24 23:59:03.049913+03');


--
-- Name: audit_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.audit_id_seq', 271, true);


--
-- Name: cashiers_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.cashiers_id_seq', 11, true);


--
-- Name: dish_recipes_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.dish_recipes_id_seq', 154, true);


--
-- Name: ingredients_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.ingredients_id_seq', 33, true);


--
-- Name: inventory_movements_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.inventory_movements_id_seq', 81, true);


--
-- Name: items_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.items_id_seq', 98, true);


--
-- Name: kitchen_items_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.kitchen_items_id_seq', 84, true);


--
-- Name: kitchen_tickets_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.kitchen_tickets_id_seq', 68, true);


--
-- Name: order_lines_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.order_lines_id_seq', 37, true);


--
-- Name: orders_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.orders_id_seq', 41, true);


--
-- Name: purchase_lines_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.purchase_lines_id_seq', 6, true);


--
-- Name: purchases_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.purchases_id_seq', 6, true);


--
-- Name: rate_hits_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.rate_hits_id_seq', 18, true);


--
-- Name: sections_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.sections_id_seq', 11, true);


--
-- Name: stock_counts_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.stock_counts_id_seq', 2, true);


--
-- Name: suppliers_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.suppliers_id_seq', 11, true);


--
-- Name: tables_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.tables_id_seq', 12, true);


--
-- Name: waiters_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.waiters_id_seq', 14, true);


--
-- Name: audit audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit
    ADD CONSTRAINT audit_pkey PRIMARY KEY (id);


--
-- Name: cashiers cashiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cashiers
    ADD CONSTRAINT cashiers_pkey PRIMARY KEY (id);


--
-- Name: dish_recipes dish_recipes_item_id_ingredient_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_recipes
    ADD CONSTRAINT dish_recipes_item_id_ingredient_id_key UNIQUE (item_id, ingredient_id);


--
-- Name: dish_recipes dish_recipes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_recipes
    ADD CONSTRAINT dish_recipes_pkey PRIMARY KEY (id);


--
-- Name: ingredients ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_pkey PRIMARY KEY (id);


--
-- Name: inventory_movements inventory_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_pkey PRIMARY KEY (id);


--
-- Name: items items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_pkey PRIMARY KEY (id);


--
-- Name: kitchen_items kitchen_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_items
    ADD CONSTRAINT kitchen_items_pkey PRIMARY KEY (id);


--
-- Name: kitchen_tickets kitchen_tickets_order_id_batch_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_order_id_batch_no_key UNIQUE (order_id, batch_no);


--
-- Name: kitchen_tickets kitchen_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_pkey PRIMARY KEY (id);


--
-- Name: order_lines order_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_lines
    ADD CONSTRAINT order_lines_pkey PRIMARY KEY (id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: orders orders_receipt_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_receipt_no_key UNIQUE (receipt_no);


--
-- Name: print_menu print_menu_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.print_menu
    ADD CONSTRAINT print_menu_pkey PRIMARY KEY (id);


--
-- Name: purchase_lines purchase_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_lines
    ADD CONSTRAINT purchase_lines_pkey PRIMARY KEY (id);


--
-- Name: purchases purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_pkey PRIMARY KEY (id);


--
-- Name: qr_design qr_design_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.qr_design
    ADD CONSTRAINT qr_design_pkey PRIMARY KEY (id);


--
-- Name: rate_hits rate_hits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_hits
    ADD CONSTRAINT rate_hits_pkey PRIMARY KEY (id);


--
-- Name: revoked_sessions revoked_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.revoked_sessions
    ADD CONSTRAINT revoked_sessions_pkey PRIMARY KEY (hash);


--
-- Name: sections sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT sections_pkey PRIMARY KEY (id);


--
-- Name: sections sections_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT sections_slug_key UNIQUE (slug);


--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (key);


--
-- Name: stock_counts stock_counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_counts
    ADD CONSTRAINT stock_counts_pkey PRIMARY KEY (id);


--
-- Name: suppliers suppliers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);


--
-- Name: tables tables_label_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables
    ADD CONSTRAINT tables_label_key UNIQUE (label);


--
-- Name: tables tables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables
    ADD CONSTRAINT tables_pkey PRIMARY KEY (id);


--
-- Name: uploads uploads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_pkey PRIMARY KEY (name);


--
-- Name: waiters waiters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.waiters
    ADD CONSTRAINT waiters_pkey PRIMARY KEY (id);


--
-- Name: audit_ts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_ts_idx ON public.audit USING btree (ts DESC);


--
-- Name: cashiers_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cashiers_name_uq ON public.cashiers USING btree (lower(name));


--
-- Name: dish_recipes_ing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dish_recipes_ing_idx ON public.dish_recipes USING btree (ingredient_id);


--
-- Name: dish_recipes_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dish_recipes_item_idx ON public.dish_recipes USING btree (item_id);


--
-- Name: ingredients_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredients_active_idx ON public.ingredients USING btree (active, category);


--
-- Name: ingredients_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ingredients_name_uq ON public.ingredients USING btree (lower(name));


--
-- Name: inventory_movements_ing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_ing_idx ON public.inventory_movements USING btree (ingredient_id, created_at DESC);


--
-- Name: inventory_movements_ref_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_ref_idx ON public.inventory_movements USING btree (ref_type, ref_id);


--
-- Name: inventory_movements_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_type_idx ON public.inventory_movements USING btree (type, created_at DESC);


--
-- Name: items_section_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX items_section_idx ON public.items USING btree (section_id, sort);


--
-- Name: kitchen_items_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_items_line_idx ON public.kitchen_items USING btree (line_id);


--
-- Name: kitchen_items_ticket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_items_ticket_idx ON public.kitchen_items USING btree (ticket_id);


--
-- Name: kitchen_tickets_sendkey_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX kitchen_tickets_sendkey_uq ON public.kitchen_tickets USING btree (order_id, send_key) WHERE (send_key IS NOT NULL);


--
-- Name: kitchen_tickets_station_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_station_idx ON public.kitchen_tickets USING btree (station, status, sent_at);


--
-- Name: kitchen_tickets_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_status_idx ON public.kitchen_tickets USING btree (status, sent_at);


--
-- Name: kitchen_tickets_waiter_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_waiter_idx ON public.kitchen_tickets USING btree (waiter_id, status, ready_at);


--
-- Name: order_lines_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_lines_order_idx ON public.order_lines USING btree (order_id);


--
-- Name: orders_one_open_per_table; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX orders_one_open_per_table ON public.orders USING btree (table_label) WHERE (status = 'open'::text);


--
-- Name: orders_opened_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_opened_at_idx ON public.orders USING btree (opened_at);


--
-- Name: orders_paid_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_paid_at_idx ON public.orders USING btree (paid_at);


--
-- Name: purchase_lines_purchase_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_lines_purchase_idx ON public.purchase_lines USING btree (purchase_id);


--
-- Name: rate_hits_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rate_hits_idx ON public.rate_hits USING btree (bucket, key, ts);


--
-- Name: stock_counts_ing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_counts_ing_idx ON public.stock_counts USING btree (ingredient_id, created_at DESC);


--
-- Name: suppliers_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX suppliers_name_uq ON public.suppliers USING btree (lower(name));


--
-- Name: dish_recipes dish_recipes_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_recipes
    ADD CONSTRAINT dish_recipes_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(id) ON DELETE RESTRICT;


--
-- Name: dish_recipes dish_recipes_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_recipes
    ADD CONSTRAINT dish_recipes_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE CASCADE;


--
-- Name: ingredients ingredients_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: inventory_movements inventory_movements_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(id) ON DELETE RESTRICT;


--
-- Name: items items_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id);


--
-- Name: items items_stock_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_stock_ingredient_id_fkey FOREIGN KEY (stock_ingredient_id) REFERENCES public.ingredients(id) ON DELETE SET NULL;


--
-- Name: kitchen_items kitchen_items_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_items
    ADD CONSTRAINT kitchen_items_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.kitchen_tickets(id) ON DELETE CASCADE;


--
-- Name: kitchen_tickets kitchen_tickets_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: kitchen_tickets kitchen_tickets_waiter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_waiter_id_fkey FOREIGN KEY (waiter_id) REFERENCES public.waiters(id) ON DELETE SET NULL;


--
-- Name: order_lines order_lines_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_lines
    ADD CONSTRAINT order_lines_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: purchase_lines purchase_lines_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_lines
    ADD CONSTRAINT purchase_lines_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(id) ON DELETE RESTRICT;


--
-- Name: purchase_lines purchase_lines_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_lines
    ADD CONSTRAINT purchase_lines_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.purchases(id) ON DELETE CASCADE;


--
-- Name: purchases purchases_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: stock_counts stock_counts_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_counts
    ADD CONSTRAINT stock_counts_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(id) ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--



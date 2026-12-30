-- =============================================================================
-- 004 - Multi-sector B2B catalogue
-- CareTrading trades physical goods and logistics capacity across six sectors:
-- Supply Chain, Agri Trading, Circular Economy, Consumer Products, Pharmacy
-- and E-commerce. All products are FICTIONAL demo reference data.
--
-- Adds:
--   trading.sectors           reference list of sectors
--   instrument attributes     unit of trade, reference price, licence needed,
--                             CO2e avoided per unit (circular economy metric)
--   trading.account_licences  regulated-goods licences granted by an admin
-- =============================================================================

CREATE TABLE trading.sectors (
  code         text PRIMARY KEY CHECK (code ~ '^[A-Z_]{3,20}$'),
  name         text NOT NULL,
  description  text NOT NULL,
  sort_order   smallint NOT NULL DEFAULT 0
);

INSERT INTO trading.sectors (code, name, description, sort_order) VALUES
  ('SUPPLY_CHAIN', 'Supply Chain',      'Freight, warehousing and cold-chain capacity',            1),
  ('AGRI',         'Agri Trading',      'Grains, oilseeds, pulses and fresh produce',              2),
  ('CIRCULAR',     'Circular Economy',  'Recycled materials and refurbished goods',                3),
  ('CONSUMER',     'Consumer Products', 'Household and personal-care goods by the case',           4),
  ('PHARMACY',     'Pharmacy',          'Pharmacy supplies; prescription stock needs a licence',   5),
  ('ECOM',         'E-commerce',        'Fulfilment, last-mile delivery and returns capacity',     6);

-- Product attributes. Prices are reference prices for the simulated market only.
ALTER TABLE trading.instruments
  ADD COLUMN unit             text NOT NULL DEFAULT 'unit' CHECK (char_length(unit) BETWEEN 1 AND 32),
  ADD COLUMN base_price       numeric(18, 2) NOT NULL DEFAULT 50 CHECK (base_price > 0),
  ADD COLUMN required_licence text CHECK (required_licence IS NULL OR required_licence ~ '^[A-Z_]{3,40}$'),
  ADD COLUMN co2e_avoided_kg  numeric(12, 2) NOT NULL DEFAULT 0 CHECK (co2e_avoided_kg >= 0),
  ADD COLUMN description      text NOT NULL DEFAULT '';

-- Retire the original stock-style demo instruments. They stay in the table
-- (orders reference them - the ledger is immutable) but can no longer trade.
UPDATE trading.instruments SET active = false, sector = 'PHARMACY'
WHERE symbol IN ('CARE', 'MEDX', 'PHRM', 'WELL', 'VITA', 'BIOT', 'RXGN', 'NRSE');

INSERT INTO trading.instruments (symbol, name, sector, unit, base_price, required_licence, co2e_avoided_kg, description) VALUES
  -- Supply Chain
  ('CONTR', 'Ocean container slot, 40 ft (Asia to Vancouver)', 'SUPPLY_CHAIN', 'slot',        2850.00, NULL, 0,    'One 40 ft container slot on a scheduled sailing'),
  ('PALLT', 'Ambient warehouse space (GTA)',                   'SUPPLY_CHAIN', 'pallet-week',   14.50, NULL, 0,    'One pallet position for one week'),
  ('COLDC', 'Cold-chain storage 2-8 C (GTA)',                  'SUPPLY_CHAIN', 'pallet-week',   38.75, NULL, 0,    'Temperature-controlled pallet position for one week'),
  -- Agri Trading
  ('WHEAT', 'Spring wheat, No. 1 grade',                       'AGRI',         'tonne',        318.00, NULL, 0,    'Bulk, FOB prairie elevator'),
  ('CANOL', 'Canola seed, No. 1 grade',                        'AGRI',         'tonne',        655.00, NULL, 0,    'Bulk, FOB prairie elevator'),
  ('LENTL', 'Red lentils, split',                              'AGRI',         'tonne',        720.00, NULL, 0,    'Bagged, 25 kg sacks'),
  ('APPLE', 'Fresh apples, mixed varieties',                   'AGRI',         'bin',          410.00, NULL, 0,    'One 360 kg orchard bin'),
  -- Circular Economy
  ('RPET',  'Recycled PET flakes, food grade',                 'CIRCULAR',     'tonne',       1180.00, NULL, 1500, 'Post-consumer bottles, washed and sorted'),
  ('ALUSC', 'Aluminium can scrap (UBC)',                       'CIRCULAR',     'tonne',       1650.00, NULL, 9000, 'Baled used beverage cans'),
  ('OCC',   'Recovered cardboard (OCC)',                       'CIRCULAR',     'tonne',        135.00, NULL, 900,  'Baled old corrugated containers'),
  ('RFLAP', 'Refurbished business laptops, grade A',           'CIRCULAR',     'unit',         285.00, NULL, 250,  'Data-wiped, tested, 1-year warranty'),
  -- Consumer Products
  ('DETRG', 'Laundry detergent, 4 L (case of 6)',              'CONSUMER',     'case',          54.90, NULL, 0,    'Private-label, HE compatible'),
  ('TISSU', 'Bath tissue, 2-ply (case of 48)',                 'CONSUMER',     'case',          41.25, NULL, 0,    'Recycled-fibre option available'),
  ('SUNSC', 'Sunscreen SPF 50, 120 mL (case of 24)',           'CONSUMER',     'case',         142.80, NULL, 0,    'Broad spectrum'),
  -- Pharmacy (no patient data is ever involved - this is wholesale stock only)
  ('NITRL', 'Nitrile exam gloves (case of 1000)',              'PHARMACY',     'case',          68.00, NULL, 0,    'Powder-free, size M'),
  ('OTCAN', 'Acetaminophen 500 mg, OTC (case of 48 bottles)',  'PHARMACY',     'case',         115.20, NULL, 0,    'Non-prescription'),
  ('AMOXI', 'Amoxicillin 500 mg capsules (case of 20 x 100)',  'PHARMACY',     'case',         264.00, 'PHARMACY_WHOLESALE', 0, 'Prescription stock - licensed buyers only'),
  -- E-commerce
  ('FULFL', 'Pick and pack fulfilment (per 100 orders)',       'ECOM',         'block',        325.00, NULL, 0,    'Same-day dispatch capacity'),
  ('PARCL', 'Last-mile parcel delivery (per 100 parcels)',     'ECOM',         'block',        890.00, NULL, 0,    'Urban next-day delivery'),
  ('RTRNS', 'Returns processing and re-commerce (per 100)',    'ECOM',         'block',        410.00, NULL, 120,  'Inspect, grade and resell returned items');

-- Every instrument must belong to a known sector from now on.
ALTER TABLE trading.instruments
  ADD CONSTRAINT instruments_sector_fk FOREIGN KEY (sector) REFERENCES trading.sectors (code);
CREATE INDEX instruments_sector_idx ON trading.instruments (sector) WHERE active;

-- ---------------------------------------------------------- licences (RLS)
-- A regulated product (required_licence IS NOT NULL) can only be traded by an
-- account holding that licence. Only an admin can grant or revoke one, and
-- never to themselves (segregation of duties) - enforced here, in the
-- database, as well as in the API.
CREATE TABLE trading.account_licences (
  user_id     uuid NOT NULL,
  licence     text NOT NULL CHECK (licence ~ '^[A-Z_]{3,40}$'),
  granted_by  uuid NOT NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, licence),
  CHECK (granted_by <> user_id)
);

ALTER TABLE trading.account_licences ENABLE ROW LEVEL SECURITY;
CREATE POLICY licences_read ON trading.account_licences FOR SELECT
  USING (user_id = trading.current_user_id() OR trading.current_app_role() IN ('admin', 'auditor'));
CREATE POLICY licences_grant ON trading.account_licences FOR INSERT
  WITH CHECK (trading.current_app_role() = 'admin' AND user_id <> trading.current_user_id() AND granted_by = trading.current_user_id());
CREATE POLICY licences_revoke ON trading.account_licences FOR DELETE
  USING (trading.current_app_role() = 'admin' AND user_id <> trading.current_user_id());

GRANT SELECT ON trading.sectors TO ct_trading_app;
GRANT SELECT, INSERT, DELETE ON trading.account_licences TO ct_trading_app;

-- =============================================================================
-- 005 - Align the catalogue with Care Trading Inc.'s business
-- Care Trading Inc. (Toronto; warehouse in Mississauga; operations in Canada,
-- the USA, India and Africa) imports, exports and distributes agricultural
-- commodities and consumer products. Six business areas:
--   Rice Trading, Agricultural Trading (to African markets), Paper Recycling,
--   Consumer Products, International Logistics, Africa Supply Chain.
--
-- Products and prices below are FICTIONAL demo data.
-- Earlier demo sectors/products are retired (active = false), never deleted:
-- the order ledger references them and is immutable.
-- =============================================================================

-- Sectors can now be retired too.
ALTER TABLE trading.sectors ADD COLUMN active boolean NOT NULL DEFAULT true;

-- Trade lane: where the goods come from and where they are delivered.
ALTER TABLE trading.instruments
  ADD COLUMN origin      text CHECK (origin IS NULL OR char_length(origin) BETWEEN 2 AND 60),
  ADD COLUMN destination text CHECK (destination IS NULL OR char_length(destination) BETWEEN 2 AND 60);

UPDATE trading.sectors SET active = false WHERE code IN ('SUPPLY_CHAIN', 'CIRCULAR', 'PHARMACY', 'ECOM');

INSERT INTO trading.sectors (code, name, description, sort_order) VALUES
  ('RICE',      'Rice Trading',            'Rice imported and exported from India, Thailand, Vietnam and Pakistan', 1),
  ('PAPER',     'Paper Recycling',         'Recovered paper and paper commodities traded internationally',          3),
  ('LOGISTICS', 'International Logistics', 'Shipping, warehousing, cargo transport and distribution',              5),
  ('AFRICA_SC', 'Africa Supply Chain',     'Supply chain services for businesses operating in East Africa',        6)
ON CONFLICT (code) DO NOTHING;

UPDATE trading.sectors SET name = 'Agricultural Trading', description = 'Agricultural products supplied to African markets', sort_order = 2, active = true WHERE code = 'AGRI';
UPDATE trading.sectors SET description = 'Food, beverages and personal-care products, imported and distributed', sort_order = 4, active = true WHERE code = 'CONSUMER';

-- Retire products outside the six business areas.
UPDATE trading.instruments SET active = false
WHERE symbol IN ('COLDC', 'APPLE', 'RPET', 'ALUSC', 'RFLAP', 'DETRG', 'TISSU', 'SUNSC',
                 'NITRL', 'OTCAN', 'AMOXI', 'FULFL', 'PARCL', 'RTRNS');

-- Keep and re-describe products that fit.
UPDATE trading.instruments SET sector = 'AGRI', origin = 'Canada', destination = 'Mombasa, Kenya',
  description = 'Bulk, for East African millers' WHERE symbol = 'WHEAT';
UPDATE trading.instruments SET sector = 'AGRI', origin = 'Canada', destination = 'Dar es Salaam, Tanzania',
  description = 'Bagged, 25 kg sacks' WHERE symbol = 'LENTL';
UPDATE trading.instruments SET sector = 'AGRI', origin = 'Canada', destination = 'Mombasa, Kenya',
  description = 'For crushing into edible oil' WHERE symbol = 'CANOL';
UPDATE trading.instruments SET sector = 'PAPER', origin = 'Canada', destination = 'India',
  description = 'Baled old corrugated containers' WHERE symbol = 'OCC';
UPDATE trading.instruments SET sector = 'LOGISTICS', origin = 'Nhava Sheva, India', destination = 'Montreal, Canada',
  name = 'Ocean container slot, 40 ft (India to Canada)', description = 'One 40 ft slot on a scheduled sailing' WHERE symbol = 'CONTR';
UPDATE trading.instruments SET sector = 'LOGISTICS', origin = NULL, destination = 'Mississauga, ON',
  name = 'Warehouse pallet space (Mississauga)', description = 'One pallet position for one week' WHERE symbol = 'PALLT';

INSERT INTO trading.instruments (symbol, name, sector, unit, base_price, required_licence, co2e_avoided_kg, origin, destination, description) VALUES
  -- Rice Trading (imports into Canada need a Safe Food for Canadians licence)
  ('BASMT', 'Basmati rice, 1121 sella',              'RICE',      'tonne',        1150.00, 'SFC_LICENCE', 0,    'India',              'Toronto, Canada',         'Extra-long grain, 25 kg bags'),
  ('JASMN', 'Jasmine rice, Hom Mali',                'RICE',      'tonne',         980.00, 'SFC_LICENCE', 0,    'Thailand',           'Toronto, Canada',         'New crop, 20 kg bags'),
  ('VNRIC', 'Long-grain white rice, 5% broken',      'RICE',      'tonne',         560.00, NULL,          0,    'Vietnam',            'Mombasa, Kenya',          'Bulk export to East Africa'),
  ('PKIRI', 'Parboiled rice, IRRI-6',                'RICE',      'tonne',         470.00, NULL,          0,    'Pakistan',           'Dar es Salaam, Tanzania', 'Bulk export to East Africa'),
  -- Agricultural Trading (to African markets)
  ('PEAS',  'Yellow peas, whole',                    'AGRI',      'tonne',         390.00, NULL,          0,    'Canada',             'Mombasa, Kenya',          'Bagged, 50 kg sacks'),
  -- Paper Recycling (CO2e avoided vs. virgin fibre; indicative factors)
  ('ONP',   'Old newsprint (ONP)',                   'PAPER',     'tonne',         160.00, NULL,          800,  'Canada',             'India',                   'Baled, sorted'),
  ('SOP',   'Sorted office paper (SOP)',             'PAPER',     'tonne',         230.00, NULL,          1000, 'USA',                'India',                   'Baled, high-grade white'),
  ('KRAFT', 'Recycled kraft liner board',            'PAPER',     'tonne',         620.00, NULL,          0,    'India',              'Nairobi, Kenya',          'Rolls for packaging converters'),
  -- Consumer Products (food & beverage need the SFC licence; personal care does not)
  ('SPICE', 'Spice assortment (case of 24)',         'CONSUMER',  'case',           96.00, 'SFC_LICENCE', 0,    'India',              'Mississauga, ON',         'Retail jars, mixed spices'),
  ('MANGO', 'Mango nectar, 1 L (case of 12)',        'CONSUMER',  'case',           21.60, 'SFC_LICENCE', 0,    'India',              'Mississauga, ON',         'Shelf-stable'),
  ('COCOW', 'Coconut water, 330 mL (case of 24)',    'CONSUMER',  'case',           34.80, 'SFC_LICENCE', 0,    'Thailand',           'Mississauga, ON',         'Shelf-stable'),
  ('SOAP',  'Herbal bath soap, 100 g (case of 72)',  'CONSUMER',  'case',           64.80, NULL,          0,    'India',              'Mississauga, ON',         'Personal care'),
  -- International Logistics
  ('CNTMB', 'Ocean container slot, 20 ft (Canada to Kenya)', 'LOGISTICS', 'slot',  2150.00, NULL,          0,    'Montreal, Canada',   'Mombasa, Kenya',          'One 20 ft slot on a scheduled sailing'),
  ('DRAYG', 'Port drayage, GTA',                     'LOGISTICS', 'container',     650.00, NULL,          0,    'Port of Montreal',   'Mississauga, ON',         'Container move to the warehouse'),
  -- Africa Supply Chain (East Africa services)
  ('MBWHS', 'Bonded warehousing, Mombasa',           'AFRICA_SC', 'pallet-week',     9.50, NULL,          0,    NULL,                 'Mombasa, Kenya',          'Customs-bonded storage'),
  ('EACUS', 'Customs clearance, Kenya / Tanzania',   'AFRICA_SC', 'shipment',      420.00, NULL,          0,    NULL,                 'East Africa',             'Brokerage and documentation'),
  ('EADST', 'Regional distribution, East Africa',    'AFRICA_SC', 'truckload',    1850.00, NULL,          0,    'Mombasa, Kenya',     'Kampala, Uganda',         'Full truckload, cross-border'),
  ('LMDAR', 'Last-mile delivery, Dar es Salaam',     'AFRICA_SC', 'block',         260.00, NULL,          0,    NULL,                 'Dar es Salaam, Tanzania', 'Per 100 drops to retailers');

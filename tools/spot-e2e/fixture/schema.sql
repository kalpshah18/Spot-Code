-- Small shop database used to test Spot Code.
CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT
);

CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers(id),
    amount REAL NOT NULL,
    created_at TEXT NOT NULL
);

INSERT INTO customers (id, name, city) VALUES (1, 'Asha', 'Pune'), (2, 'Ravi', 'Delhi'), (3, 'Meera', 'Chennai');
INSERT INTO orders (id, customer_id, amount, created_at) VALUES
    (1, 1, 250.0, '2026-11-01'), (2, 1, 100.0, '2026-11-15'), (3, 2, 75.5, '2026-11-20');

import os
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from inventory.app import create_app
from inventory.models import Base
from inventory.settings import Settings


def workbook_bytes(headers, rows):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


class InventoryApiTests(unittest.TestCase):
    def __init__(self, methodName="runTest", mode="sqlite"):
        super().__init__(methodName)
        self.mode = mode

    def setUp(self):
        if self.mode == "postgres":
            url = os.environ["INVENTORY_TEST_DATABASE_URL"]
            if "test" not in url.lower():
                raise RuntimeError("Refusing to touch a database URL that does not look like a test database.")
            self.engine = create_engine(url, pool_pre_ping=True)
            Base.metadata.drop_all(self.engine)
        else:
            self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        settings = Settings(
            database_url="sqlite://" if self.mode == "sqlite" else os.environ["INVENTORY_TEST_DATABASE_URL"],
            secret="test-secret-value-123",
            admin_username="admin",
            admin_password="schwalbe-dev",
            host="127.0.0.1",
            port=8080,
            dev=True,
            iterations=1000,
        )
        self.app = create_app(settings, self.engine, standalone=True)
        self.client = TestClient(self.app)
        self.admin = self.login("admin", "schwalbe-dev")

    def test_shared_database_keeps_website_and_inventory_audits_separate(self):
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        with engine.begin() as conn:
            conn.exec_driver_sql("CREATE TABLE audit_events (id INTEGER PRIMARY KEY, actor_email TEXT NOT NULL, action TEXT NOT NULL)")
            conn.exec_driver_sql("INSERT INTO audit_events VALUES (1, 'lead@example.com', 'backup')")
        for _ in range(2):
            app = create_app(self.app.state.settings, engine)
            app.state.desktop_key = "d" * 64
            app.state.web_key = "w" * 64
            with TestClient(app, client=("127.0.0.1", 50001)) as client:
                session = client.post("/api/auth/desktop-session", headers={"X-Desktop-Key": app.state.desktop_key})
                self.assertEqual(session.status_code, 200)
                headers = {"x-inventory-key": app.state.web_key, "x-inventory-subject": "employee:12",
                           "x-inventory-name": "lead@example.com", "x-inventory-role": "admin"}
                self.assertEqual(client.get("/api/auth/me", headers=headers).status_code, 200)
                self.assertEqual(client.get("/api/audit", headers=headers).status_code, 200)
        with engine.connect() as conn:
            self.assertEqual(conn.exec_driver_sql("SELECT action FROM audit_events").all(), [("backup",)])
            self.assertEqual(conn.exec_driver_sql("SELECT count(*) FROM inventory_audit_events").scalar(), 2)

    def test_preserve_legacy_inventory_history_and_detect_schema_failure(self):
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        app = create_app(self.app.state.settings, engine)
        app.state.desktop_key = "d" * 64
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/auth/desktop-session", headers={"X-Desktop-Key": app.state.desktop_key}).status_code, 200)
            with engine.begin() as conn:
                conn.exec_driver_sql("ALTER TABLE inventory_audit_events RENAME TO audit_events")
            self.assertEqual(client.get("/api/health").status_code, 503)
        restarted = create_app(self.app.state.settings, engine)
        with TestClient(restarted) as client:
            self.assertEqual(client.get("/api/health").status_code, 200)
        with engine.connect() as conn:
            self.assertEqual(conn.exec_driver_sql("SELECT action FROM inventory_audit_events").all(), [("user.hub_link",)])

    def test_employee_identity(self):
        integrated = create_app(self.app.state.settings, self.engine)
        integrated.state.web_key = "w" * 64
        client = TestClient(integrated, client=("127.0.0.1", 50001))
        headers = {"x-inventory-subject": "employee:12", "x-inventory-name": "lead@example.com",
                   "x-inventory-role": "admin", "x-inventory-key": "bad"}
        url = "/api/auth/me"
        self.assertEqual(client.get(url, headers=headers).status_code, 403)
        headers["x-inventory-key"] = integrated.state.web_key
        first = client.get(url, headers=headers).json()
        self.assertEqual(first["role"], "admin")
        headers["x-inventory-role"] = "employee"
        second = client.get(url, headers=headers).json()
        self.assertEqual(second["id"], first["id"])
        self.assertEqual(second["role"], "employee")
        self.assertEqual(client.get("/api/audit", headers=headers).status_code, 403)
        self.assertEqual(client.post("/api/auth/login").status_code, 404)
        self.assertEqual(client.post("/api/auth/hub-session").status_code, 404)

    def test_desktop_session(self):
        url = "/api/auth/desktop-session"
        headers = {"X-Desktop-Key": "a" * 64}
        self.assertEqual(self.client.post(url, headers=headers).status_code, 403)
        self.app.state.desktop_key = headers["X-Desktop-Key"]
        self.assertEqual(self.client.post(url).status_code, 403)
        self.assertEqual(self.client.post(url, headers={"X-Desktop-Key": "bad"}).status_code, 403)
        session = self.client.post(url, headers=headers).json()
        self.assertEqual(session["user"]["role"], "admin")
        self.assertEqual(self.client.post(url, headers=headers).json()["user"], session["user"])
        me = self.client.get("/api/auth/me", headers={"Authorization": "Bearer " + session["token"]})
        self.assertEqual(me.json(), session["user"])

    def tearDown(self):
        self.client.close()
        self.engine.dispose()

    def login(self, username, password):
        response = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        return {"Authorization": "Bearer {}".format(body["token"]), "user": body["user"]}

    def auth(self, session):
        return {"Authorization": session["Authorization"]}

    def add_product(self, part, description="Road tire", family="Tires", product_type="Passenger", qty=10):
        response = self.client.post("/api/products", headers=self.auth(self.admin), json={
            "single_barcode": "TEST-S-" + part, "package_barcode": "TEST-P-" + part, "pieces": 10,
            "product_name": "Sample", "part_number": part, "description": description, "product_family": family, "product_type": product_type, "expected_qty": qty,
        })
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def open_list(self, parts, hide=True, name="Cycle count", family="", product_type=""):
        created = self.client.post("/api/count-lists", headers=self.auth(self.admin), json={
            "name": name, "hide_expected": hide, "part_numbers": parts, "product_family": family, "product_type": product_type,
        })
        self.assertEqual(created.status_code, 200, created.text)
        opened = self.client.post("/api/count-lists/{}/open".format(created.json()["id"]), headers=self.auth(self.admin))
        self.assertEqual(opened.status_code, 200, opened.text)
        return opened.json()

    def employee(self, username="sam.lee"):
        created = self.client.post("/api/users", headers=self.auth(self.admin), json={
            "username": username, "password": "warehouse1", "role": "employee", "display_name": "Sam Lee",
        })
        self.assertEqual(created.status_code, 200, created.text)
        return self.login(username, "warehouse1")

    def test_health_and_seeded_admin(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()["database"], "postgresql" if self.mode == "postgres" else "sqlite")
        self.assertEqual([area["code"] for area in health.json()["areas"]], ["WH1_BS", "WH1_OS", "WH2_BS", "WH2_OS"])
        me = self.client.get("/api/auth/me", headers=self.auth(self.admin))
        self.assertEqual(me.json()["role"], "admin")
        self.assertEqual(self.client.post("/api/auth/login", json={"username": "admin", "password": "nope"}).status_code, 401)

    def test_roles_block_admin_actions(self):
        employee = self.employee()
        headers = self.auth(employee)
        self.assertEqual(self.client.get("/api/users", headers=headers).status_code, 403)
        self.assertEqual(self.client.get("/api/audit", headers=headers).status_code, 403)
        self.assertEqual(self.client.post("/api/products", headers=headers, json={"part_number": "A1", "expected_qty": 1}).status_code, 403)
        self.assertEqual(self.client.post("/api/count-lists", headers=headers, json={"name": "Nope", "part_numbers": ["A1"]}).status_code, 403)
        self.add_product("A1")
        count_list = self.open_list(["A1"])
        self.assertEqual(self.client.get("/api/count-lists/{}/export".format(count_list["id"]), headers=headers).status_code, 403)
        self.assertEqual(self.client.post("/api/count-lists/{}/approve".format(count_list["id"]), headers=headers).status_code, 403)
        products = self.client.get("/api/products", headers=headers)
        self.assertNotIn("expected_qty", products.json()["items"][0])
        self.assertEqual(self.client.get("/api/products", headers=self.auth(self.admin)).json()["items"][0]["expected_qty"], 10)

    def test_scan_registers_racks_shelves_and_stock(self):
        self.add_product("T-100", "Marathon", "Tires", "Race", 40)
        missing = self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "RACK-1"})
        self.assertEqual(missing.status_code, 422)
        created = self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "RACK-1", "area": "WH1_BS"})
        self.assertEqual(created.status_code, 200, created.text)
        self.assertTrue(created.json()["created"])
        self.assertEqual(created.json()["kind"], "rack")
        self.assertEqual(created.json()["storage"], "pallet")
        again = self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "rack-1", "area": "WH2_OS"})
        self.assertFalse(again.json()["created"])
        self.assertIn("WH1 BS", again.json()["warning"])
        location_id = created.json()["id"]
        shelf = self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "SHELF-9", "area": "WH2_OS"}).json()
        self.assertEqual(shelf["kind"], "shelf")
        rejected = self.client.post("/api/locations/{}/pallets".format(shelf["id"]), headers=self.auth(self.admin), json={"part_number": "T-100", "quantity": 4, "slot_label": "A"})
        self.assertEqual(rejected.status_code, 422)
        first = self.client.post("/api/locations/{}/pallets".format(location_id), headers=self.auth(self.admin), json={"part_number": "T-100", "quantity": 20, "slot_label": "A"})
        second = self.client.post("/api/locations/{}/pallets".format(location_id), headers=self.auth(self.admin), json={"part_number": "T-100", "quantity": 15, "slot_label": "B"})
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(len(second.json()["pallets"]), 2)
        self.assertEqual(sum(pallet["quantity"] for pallet in second.json()["pallets"]), 35)
        loose = self.client.put("/api/locations/{}/loose".format(shelf["id"]), headers=self.auth(self.admin), json={"part_number": "T-100", "quantity": 3})
        self.assertEqual(loose.json()["loose"][0]["quantity"], 3)
        replaced = self.client.put("/api/locations/{}/loose".format(shelf["id"]), headers=self.auth(self.admin), json={"part_number": "T-100", "quantity": 5})
        self.assertEqual(len(replaced.json()["loose"]), 1)
        self.assertEqual(replaced.json()["loose"][0]["quantity"], 5)
        self.assertEqual(self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "OS-1", "area": "WH9"}).status_code, 422)
        self.assertEqual(first.status_code, 200)

    def test_employee_bay_scans(self):
        self.add_product("A")
        self.add_product("B")
        label = dict(single_barcode="00001", package_barcode="00010", product_name="Marathon", description="HS498", part_number="A", pieces=10)
        self.assertEqual(self.client.post("/api/products/labels", headers=self.auth(self.admin), json=label).status_code, 201)
        opened = self.open_list(["A", "B"])
        url = "/api/count-lists/" + opened["id"]
        headers = self.auth(self.employee())

        def scan(bay, code, key, area="WH1_BS"):
            return self.client.post(url + "/scan", headers=headers, json=dict(
                area=area, bay=bay, code=code, idempotency_key=key))

        self.assertEqual(scan("R1", "A", "missing-bay-001").status_code, 422)
        for bay, area in [("R1", "WH1_BS"), ("S1", "WH2_OS")]:
            self.client.post("/api/locations/scan", headers=headers, json=dict(barcode=bay, area=area)).raise_for_status()
        self.assertEqual(scan("R1", "00010", "test-bundle-001").json()["quantity"], 10)
        self.assertTrue(scan("R1", "00010", "test-bundle-001").json()["replayed"])
        self.assertEqual(scan("R1", "A", "test-single-002").json()["quantity"], 11)
        self.assertEqual(scan("R1", "B", "test-single-003").json()["quantity"], 1)
        self.assertEqual(scan("S1", "A", "wrong-area-004").status_code, 422)
        self.assertEqual(scan("S1", "A", "test-shelf-005", "WH2_OS").json()["quantity"], 1)
        self.assertEqual(scan("R1", "UNKNOWN", "unknown-code-006").status_code, 422)
        item = self.client.get(url, headers=headers).json()["items"][0]
        self.assertEqual(item["actual_qty"], 12)
        self.assertEqual(item["product_name"], "Marathon")
        self.assertEqual(next(b["pieces"] for b in item["barcodes"] if b["barcode"] == "00010"), 10)
        self.assertNotIn("expected_qty", item)

    def test_automatic_bay_switch(self):
        self.add_product("A")
        self.add_product("123")
        url = "/api/count-lists/" + self.open_list(["A", "123"])["id"]
        headers = self.auth(self.employee())

        def scan(bay, code, number, mode="auto", area="WH1_BS"):
            return self.client.post(url + "/scan", headers=headers, json=dict(
                area=area, bay=bay, code=code, mode=mode, idempotency_key=f"switch-scan-{number}"))

        self.assertEqual(scan("", "A", 0).status_code, 422)
        self.assertTrue(scan("", "1", 1).json()["switched"])
        self.assertEqual(scan("1", "A", 2).json()["bay"], "1")
        self.assertEqual(scan("1", "2", 3).json()["bay"], "2")
        self.assertTrue(scan("1", "2", 3).json()["replayed"])
        self.assertEqual(scan("2", "A", 4).json()["bay"], "2")
        self.assertEqual(scan("2", "123", 5).json()["part_number"], "123")
        self.assertEqual(scan("2", "99999999", 6).status_code, 422)
        self.assertEqual(scan("2", "1", 7, area="WH2_OS").json()["area"], "WH2_OS")
        self.assertEqual(scan("2", "1", 8).json()["bay"], "1")
        self.assertEqual(scan("1", "3", 9, "bay").json()["bay"], "3")
        self.assertEqual(scan("3", "A", 10, "product").json()["bay"], "3")
        rows = self.client.get(url, headers=headers).json()["items"]
        part = next(row for row in rows if row["part_number"] == "A")
        self.assertEqual([row["bay"] for row in part["scans"]], ["1", "2", "3"])

    def test_upgrade_keeps_existing_bay_ids(self):
        def scan(area):
            response = self.client.post("/api/locations/scan", headers=self.auth(self.admin),
                                        json={"barcode": "1", "area": area})
            response.raise_for_status()
            return response.json()["id"]

        original = scan("WH1_BS")
        with self.engine.begin() as conn:
            conn.exec_driver_sql("CREATE UNIQUE INDEX uq_locations_barcode_ci ON locations (lower(barcode))")
            conn.exec_driver_sql("DROP INDEX uq_locations_area_barcode_ci")
            conn.exec_driver_sql("DROP INDEX uq_locations_barcode_label_ci")
        create_app(self.app.state.settings, self.engine, standalone=True)
        self.assertEqual(scan("WH1_BS"), original)
        self.assertNotEqual(scan("WH2_BS"), original)

    def test_offline_replay_checks_counter_and_pack(self):
        self.add_product("T-100", qty=2)
        url = "/api/count-lists/" + self.open_list(["T-100"], hide=False)["id"]
        headers = self.auth(self.employee("original"))
        counter = self.client.get(url, headers=headers).json()["counter_id"]
        bay = dict(counter_id=counter, area="WH2_BS", bay="", code="1", mode="bay", idempotency_key="offline-bay-1")
        self.client.post(url + "/scan", headers=headers, json=bay).raise_for_status()
        scan = dict(bay, mode="product", code="T-100", bay="1", idempotency_key="offline-product-1",
                    part_number="T-100", pieces=1)
        other = self.auth(self.employee("different"))
        self.assertEqual(self.client.post(url + "/scan", headers=other, json=scan).status_code, 403)
        for changed in [dict(scan, pieces=10), dict(scan, part_number="other")]:
            self.assertEqual(self.client.post(url + "/scan", headers=headers, json=changed).status_code, 409)
        for _ in range(2):
            self.client.post(url + "/scan", headers=headers, json=scan).raise_for_status()
        self.assertEqual(self.client.get(url, headers=headers).json()["items"][0]["actual_qty"], 1)

    def test_two_teams_count_same_part_and_bay_number_in_different_areas(self):
        self.add_product("T-100", qty=2)
        url = "/api/count-lists/" + self.open_list(["T-100"], hide=False)["id"]
        first, second = self.auth(self.employee("west")), self.auth(self.employee("east"))

        def count(job):
            headers, area = job
            with TestClient(self.app) as client:
                for bay, code in [("", "1"), ("1", "T-100")]:
                    result = client.post(url + "/scan", headers=headers, json={
                        "area": area, "bay": bay, "code": code, "mode": "auto",
                        "idempotency_key": f"parallel-{area}-{code}",
                    })
                    self.assertEqual(result.status_code, 200, result.text)
                return result.json()["quantity"]

        jobs = [(first, "WH1_BS"), (second, "WH2_BS")]
        if self.mode == "postgres":
            with ThreadPoolExecutor(max_workers=2) as pool:
                self.assertEqual(list(pool.map(count, jobs)), [1, 1])
        else:
            self.assertEqual(list(map(count, jobs)), [1, 1])
        for headers, own_area in jobs:
            row = self.client.get(url, headers=headers).json()["items"][0]
            self.assertEqual(row["actual_qty"], 2)
            self.assertTrue(row["can_lock"])
            self.assertEqual({log["area"] for log in row["scans"]}, {"WH1 BS", "WH2 BS"})
            self.assertEqual([log["area"] for log in row["scans"] if log["editable"]], [own_area.replace("_", " ")])
        ambiguous = self.client.post("/api/locations/scan", headers=first, json={"barcode": "1"})
        self.assertEqual(ambiguous.status_code, 422)
        duplicate = self.client.post(url + "/scan", headers=second, json={
            "area": "WH1_BS", "bay": "1", "code": "T-100", "mode": "auto", "idempotency_key": "duplicate-worker"})
        self.assertEqual(duplicate.status_code, 409)

    def test_count_folders_and_master(self):
        self.add_product("T-100", qty=10)
        self.add_product("T-200", qty=5)
        admin = self.auth(self.admin)
        employee = self.auth(self.employee())
        url = "/api/count-lists"
        first = self.open_list(["T-100"], name="West")
        folder = self.client.post(url + "/folders", headers=admin, json={"name": "March"}).json()
        fid = folder["id"]
        self.assertEqual(self.client.post(url + "/folders", headers=admin, json={"name": "march"}).status_code, 409)
        self.assertEqual(self.client.get(url + "/folders", headers=admin).json(), [folder])
        dest = url + "/" + first["id"] + "/folder"
        for endpoint in ["/folders", "/master"]:
            self.assertEqual(self.client.get(url + endpoint, headers=employee).status_code, 403)
        self.assertEqual(self.client.patch(dest, headers=employee, json={"folder_id": fid}).status_code, 403)
        self.assertEqual(self.client.patch(dest, headers=admin, json={"folder_id": "missing"}).status_code, 404)
        second = self.client.post(url, headers=admin, json=dict(
            name="East", folder_id=fid, part_numbers=["T-100", "T-200"])).json()
        self.assertEqual(second["folder_id"], fid)

        def master(scope):
            return self.client.get(url + "/master", headers=admin, params={"folder": scope}).json()

        self.assertEqual(len(master("unfiled")), 1)
        self.assertEqual(len(master(fid)), 2)
        self.assertEqual(len(master("all")), 2)
        self.client.patch(dest, headers=admin, json={"folder_id": fid}).raise_for_status()
        self.assertEqual(master("unfiled"), [])
        self.assertEqual(self.client.get(url, headers=employee).json()[0]["folder_name"], "March")
        for i, code in enumerate(["1", "T-100", "2", "T-100"]):
            self.client.post(url + "/" + first["id"] + "/scan", headers=employee, json=dict(
                area="WH1_BS", bay="1" if i < 2 else "2", code=code, mode="auto",
                idempotency_key=f"master-scan-{i}")).raise_for_status()
        row = master(fid)[0]
        self.assertEqual((row["actual_qty"], row["expected_qty"], row["counted"]), (2, 20, 1))
        self.assertEqual(len(row["sources"]), 2)
        self.client.patch(dest, headers=admin, json={"folder_id": None}).raise_for_status()
        self.assertEqual(master(fid)[0]["actual_qty"], 0)
        self.assertEqual(master("unfiled")[0]["actual_qty"], 2)

    def test_admin_removes_other_counters_scans(self):
        self.add_product("T-100", qty=3)
        url = "/api/count-lists/" + self.open_list(["T-100"], hide=False)["id"]
        admin = self.auth(self.admin)
        employee = self.auth(self.employee())
        for i, code in enumerate(["1", "T-100", "T-100", "T-100"]):
            self.client.post(url + "/scan", headers=employee, json=dict(
                area="WH1_BS", bay="1", code=code, mode="auto", idempotency_key=f"admin-remove-{i}")).raise_for_status()
        def item(headers):
            return self.client.get(url, headers=headers).json()["items"][0]
        self.assertNotIn("counter_name", item(employee)["scans"][0])
        logs = item(admin)["scans"]
        self.assertTrue(logs[0]["counter_name"])
        paths = [url + "/scans/" + log["id"] for log in logs]
        remove = dict(action="remove", version=1)
        self.assertEqual(self.client.patch(paths[0], headers=admin, json=dict(packages=2, version=1)).status_code, 403)
        self.client.patch(paths[0], headers=admin, json=remove).raise_for_status()
        self.assertEqual(item(employee)["actual_qty"], 2)
        self.client.post(url + "/review", headers=admin).raise_for_status()
        self.assertEqual(self.client.patch(paths[1], headers=employee, json=remove).status_code, 409)
        self.client.patch(paths[1], headers=admin, json=remove).raise_for_status()
        self.assertEqual(item(admin)["actual_qty"], 1)
        self.client.post(url + "/approve", headers=admin).raise_for_status()
        self.assertEqual(self.client.patch(paths[2], headers=admin, json=remove).status_code, 409)

    def test_remove_scan(self):
        self.add_product("T-100", qty=1)
        url = "/api/count-lists/" + self.open_list(["T-100"], hide=False)["id"]
        headers = self.auth(self.employee())
        other = self.auth(self.employee("another"))

        def scan(code, key):
            self.client.post(url + "/scan", headers=headers, json=dict(
                area="WH2_BS", bay="1", code=code, mode="auto", idempotency_key=key)).raise_for_status()

        def item():
            return self.client.get(url, headers=headers).json()["items"][0]

        scan("1", "remove-bay-1")
        scan("T-100", "remove-first")
        scan("T-100", "remove-second")
        first, second = item()["scans"]
        path = url + "/scans/" + first["id"]
        remove = dict(action="remove", version=1)
        self.assertEqual(self.client.patch(path, headers=other, json=remove).status_code, 403)
        self.client.patch(path, headers=headers, json=dict(packages=20, version=1)).raise_for_status()
        self.assertEqual(self.client.patch(path, headers=headers, json=remove).status_code, 409)
        self.client.patch(path, headers=headers, json=dict(remove, version=2)).raise_for_status()
        self.assertEqual(item()["actual_qty"], 1)
        self.assertEqual(item()["scans"], [second])
        path = url + "/scans/" + second["id"]
        part = dict(part_number="T-100")
        self.client.post(url + "/lock", headers=headers, json=part).raise_for_status()
        self.assertEqual(self.client.patch(path, headers=headers, json=remove).status_code, 409)
        self.client.post(url + "/unlock", headers=headers, json=part).raise_for_status()
        self.client.patch(path, headers=headers, json=remove).raise_for_status()
        self.assertEqual(self.client.patch(path, headers=headers, json=remove).status_code, 404)
        self.assertFalse(item()["counted"])
        self.assertEqual(item()["scans"], [])
        scan("T-100", "remove-second")
        self.assertFalse(item()["counted"])
        scan("T-100", "remove-third")
        self.assertEqual(item()["actual_qty"], 1)

    def test_individual_scan_edits(self):
        label = dict(single_barcode="SINGLE", package_barcode="PACK10", product_name="Marathon", description="HS498", part_number="A", pieces=10)
        self.client.post("/api/products/labels", headers=self.auth(self.admin), json=label).raise_for_status()
        url = "/api/count-lists/" + self.open_list(["A"])["id"]
        headers = self.auth(self.employee())
        self.client.post("/api/locations/scan", headers=headers, json=dict(barcode="R1", area="WH1_BS")).raise_for_status()

        def item():
            return self.client.get(url, headers=headers).json()["items"][0]

        def scan(i):
            return self.client.post(url + "/scan", headers=headers, json=dict(
                area="WH1_BS", bay="R1", code="A" if i else "PACK10", idempotency_key=f"scan-history-{i}"))

        scan(0).raise_for_status()
        scan(0).raise_for_status()
        # Simulate the first release, which stored a receipt but no scan row.
        from inventory.models import BayScan
        from inventory.service import restore_scan_history
        with self.app.state.session_factory() as db:
            db.query(BayScan).delete()
            restore_scan_history(db)
            db.commit()
            restore_scan_history(db)
            db.commit()
        self.assertEqual(len(item()["scans"]), 1)
        self.assertEqual(item()["actual_qty"], 10)
        first = item()["scans"][0]
        path = url + "/scans/" + first["id"]
        update = {"packages": 20, "version": 1}
        other = self.auth(self.employee("another"))
        self.assertEqual(self.client.patch(path, headers=other, json=update).status_code, 403)
        self.assertEqual(self.client.patch(path, headers=headers, json=dict(packages=1.5, version=1)).status_code, 422)
        self.client.patch(path, headers=headers, json=update).raise_for_status()
        self.assertEqual(item()["actual_qty"], 200)
        self.assertEqual(self.client.patch(path, headers=headers, json=update).status_code, 409)
        for i in range(1, 15):
            scan(i).raise_for_status()
        logs = item()["scans"]
        self.assertEqual(len(logs), 15)
        self.assertEqual(item()["actual_qty"], 214)
        self.client.patch(url + "/scans/" + logs[1]["id"], headers=headers, json=update).raise_for_status()
        self.assertEqual(item()["actual_qty"], 233)
        self.assertEqual(item()["scans"][0]["packages"], 20)
        self.client.post(url + "/review", headers=self.auth(self.admin)).raise_for_status()
        self.assertEqual(self.client.patch(path, headers=headers, json=update).status_code, 409)

    def test_manual_product_labels(self):
        url = "/api/products/labels"
        headers = self.auth(self.admin)
        data = dict(single_barcode="00001", package_barcode="00010", product_name="Marathon E-Plus", description="HS498",
                    part_number="11159055.01", pieces=10)
        first = self.client.post(url, headers=headers, json=data)
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual([(b["barcode"], b["pieces"]) for b in first.json()["barcodes"]], [("00001", 1), ("00010", 10)])
        self.assertEqual(self.client.post(url, headers=headers, json=data).status_code, 409)
        self.client.patch("/api/products", headers=headers, json={"part_number": data["part_number"], "expected_qty": 37}).raise_for_status()
        for key in ["single_barcode", "package_barcode"]:
            self.assertEqual(self.client.post(url, headers=headers, json=dict(data, **{key: " "})).status_code, 422)
        self.assertEqual(self.client.post(url, headers=headers, json=dict(data, package_barcode="00001")).status_code, 422)
        conflict = dict(data, part_number="NEW", single_barcode="UNUSED")
        self.assertEqual(self.client.post(url, headers=headers, json=conflict).status_code, 409)
        self.assertEqual(self.client.get("/api/products/scan?barcode=UNUSED", headers=headers).status_code, 404)
        renamed = self.client.patch("/api/products", headers=headers, json={
            "part_number": data["part_number"], "product_name": "New name",
        }).json()
        self.assertEqual(renamed["product_name"], "New name")
        self.assertEqual([b["product_name"] for b in renamed["barcodes"]], ["New name", "New name"])
        self.assertEqual(renamed["expected_qty"], 37)
        for key, value in [("pieces", 0), ("pieces", 1.5), ("product_name", " "), ("description", "")]:
            response = self.client.post(url, headers=headers, json={**data, key: value})
            self.assertEqual(response.status_code, 422, response.text)

    def test_bundle_and_single_labels(self):
        headers = self.auth(self.admin)
        part = "11159055.01"
        self.client.post("/api/products", headers=headers, json=dict(
            part_number=part, description="HS498", product_name="Original", single_barcode="000TEST",
            package_barcode="4026495895682", pieces=10, expected_qty=87)).raise_for_status()
        def upload():
            data = workbook_bytes(["Barcode", "Product Name", "Description", "Part Number", "Pieces"],
                                  [[code, "MARATHON E-PLUS", "HS498 50-622 28x2.00", sku, qty]
                                   for code, sku, qty in [("4026495895682", part, 10), ("000TEST", part, 1),
                                                          ("4026495895682", part, 1), ("BAD", part, 0),
                                                          ("OTHER", part, 1.5)]])
            response = self.client.post("/api/products/import", headers=headers, files={"file": ("labels.xlsx", data)})
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()
        result = upload()
        self.assertEqual((result["updated"] + result["unchanged"], result["skipped"]), (2, 3))
        self.assertEqual(upload()["unchanged"], 2)
        for code, pieces in [("4026495895682", 10), ("000TEST", 1)]:
            label = self.client.get("/api/products/scan", params={"barcode": code}, headers=headers).json()
            self.assertEqual((label["part_number"], label["pieces"]), (part, pieces))
        products = self.client.get("/api/products?q=marathon", headers=headers).json()["items"]
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0]["expected_qty"], 87)
        self.assertEqual(len(products[0]["barcodes"]), 2)
        self.assertEqual(self.client.get("/api/products/scan?barcode=BAD", headers=headers).status_code, 404)

    def test_update_product_barcodes(self):
        admin = self.auth(self.admin)
        employee = self.auth(self.employee())
        self.add_product("ABC", qty=37)
        self.add_product("XYZ")
        path = "/api/count-lists/" + self.open_list(["ABC"])["id"]
        def scan(i, code):
            return self.client.post(path + "/scan", headers=employee, json=dict(
                area="WH1_BS", bay="1", code=code, mode="auto", idempotency_key=f"change-label-{i}"))
        scan(1, "1").raise_for_status()
        scan(2, "TEST-P-ABC").raise_for_status()
        changes = [dict(original="TEST-S-ABC", original_pieces=1, barcode="000001", pieces=1),
                   dict(original="TEST-P-ABC", original_pieces=10, barcode="000008", pieces=8)]
        body = dict(part_number="ABC", barcode_changes=changes)
        def patch(**kwargs):
            return self.client.patch("/api/products", headers=admin, json={**body, **kwargs})
        self.assertEqual(self.client.patch("/api/products", headers=employee, json=body).status_code, 403)
        self.assertEqual(patch(expected_qty=55, barcode_changes=[changes[0], dict(changes[1], barcode="TEST-P-XYZ")]).status_code, 409)
        saved = patch()
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["expected_qty"], 37)
        self.assertEqual(patch().status_code, 409)
        self.assertEqual(scan(3, "TEST-P-ABC").status_code, 422)
        scan(4, "000008").raise_for_status()
        scan(5, "000001").raise_for_status()
        row = self.client.get(path, headers=employee).json()["items"][0]
        self.assertEqual(row["actual_qty"], 19)
        self.assertEqual(row["scans"][0]["pieces"], 10)
        added = patch(barcode_changes=[dict(barcode="NEW-PACK", pieces=5)])
        self.assertEqual(len(added.json()["barcodes"]), 3)

    def test_required_barcode_columns(self):
        headers = self.auth(self.admin)
        def upload(cols, rows):
            return self.client.post("/api/products/import", headers=headers,
                                    files={"file": ("products.xlsx", workbook_bytes(cols, rows))})
        columns = ["Part Number", "Product Name", "Description", "Single Unit Barcode",
                   "Packaged Unit Barcode", "Pieces per Package"]
        rows = [["A", "Tire", "Test", "0001A", "0010A", 10],
                ["B", "Tire", "Test", "0001B", "", 10],
                ["C", "Tire", "Test", "", "0010C", 10],
                ["D", "Tire", "Test", "same", "same", 10],
                ["E", "Tire", "Test", "0001E", "0010E", 1]]
        result = upload(columns, rows).json()
        self.assertEqual((result["created"], result["skipped"]), (1, 4))
        self.assertEqual(upload(columns, rows[:1]).json()["unchanged"], 1)
        self.assertEqual(upload(columns[:-1], rows[:1]).status_code, 400)
        self.assertEqual(upload(["Barcode", "Product Name", "Part Number", "Pieces"],
                                [["B1", "Tire", "B", 1]]).json()["skipped"], 1)
        stock = upload(["Part Number", "Qty"], [["A", 53], ["B", 32]]).json()
        self.assertEqual((stock["updated"], stock["skipped"]), (1, 1))
        products = self.client.get("/api/products", headers=headers).json()["items"]
        self.assertEqual(len(products), 1)
        self.assertEqual(products[0]["expected_qty"], 53)
        self.assertEqual([(b["barcode"], b["pieces"]) for b in products[0]["barcodes"]], [("0001A", 1), ("0010A", 10)])

    def test_import_and_filtered_count_list(self):
        self.add_product("1111")
        self.add_product("2222")
        content = workbook_bytes(
            ["Item Number", "Item Description", "Product Family", "Product Type", "Quantity On Hand"],
            [["1111", "Front tire", "Tires", "Passenger", 8], ["2222", "Tube", "Tubes", "Race", 2], ["1111", "Duplicate", "Tires", "Passenger", 9], ["", "Blank", "Tires", "Passenger", 1]],
        )
        imported = self.client.post("/api/products/import", headers=self.auth(self.admin), files={"file": ("ap-plus.xlsx", content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
        self.assertEqual(imported.status_code, 200, imported.text)
        self.assertEqual(imported.json()["updated"], 2)
        self.assertEqual(imported.json()["skipped"], 2)
        updated = self.client.patch("/api/products", headers=self.auth(self.admin), json={"part_number": "2222", "expected_qty": 4, "description": "Butyl tube"})
        self.assertEqual(updated.json()["expected_qty"], 4)
        self.assertEqual(updated.json()["description"], "Butyl tube")
        facets = self.client.get("/api/products/facets", headers=self.auth(self.admin)).json()
        self.assertIn("Tires", facets["families"])
        created = self.client.post("/api/count-lists", headers=self.auth(self.admin), json={"name": "Tire family", "hide_expected": True, "product_family": "tires", "product_type": "Passenger"})
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual([item["part_number"] for item in created.json()["items"]], ["1111"])
        self.assertEqual(created.json()["items"][0]["expected_qty"], 8)
        self.assertEqual(created.json()["items"][0]["description"], "Front tire")
        missing = self.client.post("/api/count-lists", headers=self.auth(self.admin), json={"name": "Missing", "part_numbers": ["NOPE"]})
        self.assertEqual(missing.status_code, 400)
        combined = self.client.post("/api/count-lists", headers=self.auth(self.admin), json={"name": "Both", "part_numbers": ["2222"], "product_family": "Tires"})
        self.assertEqual(sorted(item["part_number"] for item in combined.json()["items"]), ["1111", "2222"])

    def test_blind_count_duplicate_recount_and_export(self):
        self.add_product("T-100", qty=30)
        self.add_product("T-200", description="Rear", qty=5)
        employee = self.employee()
        count_list = self.open_list(["T-100", "T-200"], hide=True)
        hidden = self.client.get("/api/count-lists/{}".format(count_list["id"]), headers=self.auth(employee))
        self.assertEqual(hidden.status_code, 200, hidden.text)
        self.assertNotIn("expected_qty", hidden.json()["items"][0])
        self.assertNotIn("variance", hidden.json()["items"][0])
        self.assertNotIn("discrepancies", hidden.json()["totals"])
        visible = self.client.get("/api/count-lists/{}".format(count_list["id"]), headers=self.auth(self.admin))
        self.assertEqual(visible.json()["items"][0]["expected_qty"], 30)
        rack = self.client.post("/api/locations/scan", headers=self.auth(employee), json={"barcode": "WH1-R-4", "area": "WH1_BS"}).json()
        shelf = self.client.post("/api/locations/scan", headers=self.auth(employee), json={"barcode": "WH2-S-2", "area": "WH2_OS"}).json()
        bad_team = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Bay team", "member_one": "Sam", "member_two": "Sam", "idempotency_key": "team-same-1",
            "location_barcode": rack["barcode"], "lines": [{"part_number": "T-100", "quantity": 12, "kind": "pallet", "pallet_key": "1"}],
        })
        self.assertEqual(bad_team.status_code, 422)
        payload = {
            "team_name": "Bay team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "submit-pallet-1",
            "location_barcode": rack["barcode"],
            "lines": [
                {"part_number": "T-100", "quantity": 12, "kind": "pallet", "pallet_key": "1"},
                {"part_number": "T-100", "quantity": 18, "kind": "pallet", "pallet_key": "2"},
            ],
        }
        submitted = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json=payload)
        self.assertEqual(submitted.status_code, 200, submitted.text)
        self.assertEqual(len(submitted.json()["entries"]), 2)
        replay = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json=payload)
        self.assertTrue(replay.json()["replayed"])
        self.assertEqual(replay.json()["entries"][0]["id"], submitted.json()["entries"][0]["id"])
        duplicate = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Bay team", "member_one": "Riley", "member_two": "Sam", "idempotency_key": "submit-pallet-2",
            "location_barcode": rack["barcode"], "lines": [{"part_number": "T-100", "quantity": 9, "kind": "pallet", "pallet_key": "1"}],
        })
        self.assertEqual(duplicate.status_code, 409)
        loose = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Bay team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "submit-loose-1",
            "location_barcode": shelf["barcode"], "lines": [{"part_number": "T-100", "quantity": 4, "kind": "loose"}],
        })
        self.assertEqual(loose.status_code, 200, loose.text)
        wrong_kind = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Bay team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "submit-wrong-1",
            "location_barcode": shelf["barcode"], "lines": [{"part_number": "T-200", "quantity": 1, "kind": "pallet", "pallet_key": "1"}],
        })
        self.assertEqual(wrong_kind.status_code, 422)
        missing = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Other pair", "member_one": "Alex", "member_two": "Jordan", "idempotency_key": "submit-zero-1",
            "lines": [{"part_number": "T-200", "quantity": 0, "kind": "unfound"}],
        })
        self.assertEqual(missing.status_code, 200, missing.text)
        progress = self.client.get("/api/count-lists/{}/progress".format(count_list["id"]), headers=self.auth(self.admin)).json()
        by_part = {item["part_number"]: item for item in progress["items"]}
        self.assertEqual(by_part["T-100"]["actual_qty"], 34)
        self.assertEqual(by_part["T-100"]["variance"], 4)
        self.assertEqual(by_part["T-200"]["actual_qty"], 0)
        self.assertEqual(by_part["T-200"]["variance"], -5)
        self.assertEqual(progress["totals"]["discrepancies"], 2)
        incomplete = self.client.post("/api/count-lists/{}/approve".format(count_list["id"]), headers=self.auth(self.admin))
        self.assertEqual(incomplete.status_code, 200, incomplete.text)
        locked = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Bay team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "after-approve",
            "lines": [{"part_number": "T-200", "quantity": 0, "kind": "unfound"}],
        })
        self.assertEqual(locked.status_code, 400)
        exported = self.client.get("/api/count-lists/{}/export".format(count_list["id"]), headers=self.auth(self.admin))
        self.assertEqual(exported.status_code, 200, exported.text)
        sheet = load_workbook(BytesIO(exported.content))["Reconciled inventory"]
        self.assertEqual(sheet["A6"].value, "Part number")
        self.assertEqual(sheet["E6"].value, "Expected quantity")
        values = {sheet.cell(row, 1).value: sheet.cell(row, 6).value for row in range(7, 9)}
        self.assertEqual(values["T-100"], 34)
        self.assertEqual(values["T-200"], 0)

    def test_recount_replaces_quantities_and_audit_records_changes(self):
        self.add_product("T-100", qty=10)
        employee = self.employee("alex.kim")
        count_list = self.open_list(["T-100"], hide=False, name="Recount me")
        shown = self.client.get("/api/count-lists/{}".format(count_list["id"]), headers=self.auth(employee)).json()
        self.assertEqual(shown["items"][0]["expected_qty"], 10)
        self.client.post("/api/locations/scan", headers=self.auth(employee), json={"barcode": "R-9", "area": "WH2_BS"})
        self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Night crew", "member_one": "Alex", "member_two": "Kim", "idempotency_key": "night-001",
            "location_barcode": "R-9", "lines": [{"part_number": "T-100", "quantity": 2, "kind": "pallet", "pallet_key": "P1"}],
        })
        review = self.client.post("/api/count-lists/{}/review".format(count_list["id"]), headers=self.auth(self.admin))
        self.assertEqual(review.status_code, 200, review.text)
        blocked = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Night crew", "member_one": "Alex", "member_two": "Kim", "idempotency_key": "night-002",
            "location_barcode": "R-9", "lines": [{"part_number": "T-100", "quantity": 3, "kind": "pallet", "pallet_key": "P2"}],
        })
        self.assertEqual(blocked.status_code, 400)
        recounted = self.client.post("/api/count-lists/{}/recount".format(count_list["id"]), headers=self.auth(self.admin), json={"part_numbers": ["T-100"], "reason": "Variance is too large"})
        self.assertEqual(recounted.json()["status"], "open")
        self.assertFalse(recounted.json()["items"][0]["counted"])
        resent = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Night crew", "member_one": "Alex", "member_two": "Kim", "idempotency_key": "night-003",
            "location_barcode": "R-9", "lines": [{"part_number": "T-100", "quantity": 10, "kind": "pallet", "pallet_key": "P1"}],
        })
        self.assertEqual(resent.status_code, 200, resent.text)
        progress = self.client.get("/api/count-lists/{}/progress".format(count_list["id"]), headers=self.auth(self.admin)).json()
        self.assertEqual(progress["items"][0]["actual_qty"], 10)
        self.assertEqual(progress["items"][0]["variance"], 0)
        audit = self.client.get("/api/audit?limit=50", headers=self.auth(self.admin)).json()
        actions = {item["action"] for item in audit["items"]}
        self.assertTrue({"location.register", "product.create", "count_list.create", "count.submit", "count_list.recount"} <= actions)
        created = next(item for item in audit["items"] if item["action"] == "product.create")
        self.assertEqual(created["after"]["part_number"], "T-100")
        self.assertIsNone(created["before"])

    def test_last_administrator_cannot_be_removed(self):
        other = self.client.post("/api/users", headers=self.auth(self.admin), json={"username": "second.admin", "password": "warehouse1", "role": "admin", "display_name": "Second"})
        self.assertEqual(other.status_code, 200, other.text)
        me = self.client.get("/api/auth/me", headers=self.auth(self.admin)).json()
        demote = self.client.patch("/api/users/{}".format(me["id"]), headers=self.auth(self.admin), json={"role": "employee"})
        self.assertEqual(demote.status_code, 400)
        removed = self.client.patch("/api/users/{}".format(other.json()["id"]), headers=self.auth(self.admin), json={"active": False})
        self.assertEqual(removed.status_code, 200, removed.text)
        last = self.client.patch("/api/users/{}".format(me["id"]), headers=self.auth(self.admin), json={"active": False})
        self.assertEqual(last.status_code, 400)

    def test_parallel_submissions_on_postgres(self):
        if self.mode != "postgres":
            self.skipTest("Simultaneous device access is verified against PostgreSQL.")
        self.add_product("T-100", qty=10)
        count_list = self.open_list(["T-100"], hide=True, name="Parallel")
        self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "P-RACK", "area": "WH1_BS"})
        self.client.post("/api/locations/scan", headers=self.auth(self.admin), json={"barcode": "P-SHELF", "area": "WH1_OS"})

        def submit(key, barcode, kind, pallet_key):
            client = TestClient(self.app)
            try:
                response = client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(self.admin), json={
                    "team_name": "Device team", "member_one": "Dee", "member_two": "Vic", "idempotency_key": key,
                    "location_barcode": barcode, "lines": [{"part_number": "T-100", "quantity": 4, "kind": kind, "pallet_key": pallet_key}],
                })
                return response.status_code
            finally:
                client.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda item: submit(*item), [
                ("parallel-same-a", "P-RACK", "pallet", "1"),
                ("parallel-same-b", "P-RACK", "pallet", "1"),
            ]))
        self.assertEqual(sorted(statuses), [200, 409])
        progress = self.client.get("/api/count-lists/{}/progress".format(count_list["id"]), headers=self.auth(self.admin)).json()
        self.assertEqual(progress["items"][0]["actual_qty"], 4)
        with ThreadPoolExecutor(max_workers=2) as pool:
            both = list(pool.map(lambda item: submit(*item), [
                ("parallel-diff-a", "P-RACK", "pallet", "2"),
                ("parallel-diff-b", "P-SHELF", "loose", ""),
            ]))
        self.assertEqual(sorted(both), [200, 200])
        progress = self.client.get("/api/count-lists/{}/progress".format(count_list["id"]), headers=self.auth(self.admin)).json()
        self.assertEqual(progress["items"][0]["actual_qty"], 12)

    def test_lock_matching_sku_and_keep_it_when_expected_quantities_refresh(self):
        self.add_product("T-100", qty=10)
        self.add_product("T-200", description="Rear", qty=4)
        employee = self.employee()
        count_list = self.open_list(["T-100", "T-200"], hide=False)
        rack = self.client.post("/api/locations/scan", headers=self.auth(employee), json={"barcode": "LOCK-RACK", "area": "WH1_BS"}).json()
        submitted = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Lock team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "lock-match-1",
            "location_barcode": rack["barcode"],
            "lines": [
                {"part_number": "T-100", "quantity": 10, "kind": "pallet", "pallet_key": "1"},
                {"part_number": "T-200", "quantity": 3, "kind": "pallet", "pallet_key": "2"},
            ],
        })
        self.assertEqual(submitted.status_code, 200, submitted.text)
        mismatch = self.client.post("/api/count-lists/{}/lock".format(count_list["id"]), headers=self.auth(employee), json={"part_number": "T-200"})
        self.assertEqual(mismatch.status_code, 400)
        locked = self.client.post("/api/count-lists/{}/lock".format(count_list["id"]), headers=self.auth(employee), json={"part_number": "T-100"})
        self.assertEqual(locked.status_code, 200, locked.text)
        locked_item = next(item for item in locked.json()["items"] if item["part_number"] == "T-100")
        self.assertTrue(locked_item["locked"])
        self.assertFalse(locked_item["can_lock"])
        self.assertTrue(locked_item["locked_at"])
        attempt = self.client.post("/api/count-lists/{}/entries".format(count_list["id"]), headers=self.auth(employee), json={
            "team_name": "Second", "member_one": "John", "member_two": "Riley", "idempotency_key": "locked-phone-1",
            "lines": [{"part_number": "T-100", "quantity": 0, "kind": "unfound"}],
        })
        self.assertEqual(attempt.status_code, 409, attempt.text)

        blocked = self.client.post("/api/count-lists/{}/expected".format(count_list["id"]), headers=self.auth(self.admin), json={"part_number": "T-100", "expected_qty": 7})
        self.assertEqual(blocked.status_code, 400)
        manual = self.client.post("/api/count-lists/{}/expected".format(count_list["id"]), headers=self.auth(self.admin), json={"part_number": "T-200", "expected_qty": 3})
        self.assertEqual(manual.status_code, 200, manual.text)
        self.assertEqual(next(item for item in manual.json()["items"] if item["part_number"] == "T-200")["expected_qty"], 3)

        workbook = workbook_bytes(["SKU", "AP+"], [["T-100", 2], ["T-200", 9]])
        imported = self.client.post(
            "/api/count-lists/{}/expected/import".format(count_list["id"]),
            headers=self.auth(self.admin),
            files={"file": ("ap-plus.xlsx", workbook, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(imported.status_code, 200, imported.text)
        self.assertEqual(imported.json()["import"]["skipped_locked"], 1)
        self.assertEqual(imported.json()["import"]["updated"], 1)
        items = {item["part_number"]: item for item in imported.json()["items"]}
        self.assertEqual(items["T-100"]["expected_qty"], 10)
        self.assertTrue(items["T-100"]["locked"])
        self.assertEqual(items["T-100"]["locked_at"], locked_item["locked_at"])
        self.assertEqual(items["T-100"]["locked_by_name"], "Sam Lee")
        self.assertEqual(items["T-100"]["actual_qty"], 10)
        self.assertEqual(items["T-200"]["expected_qty"], 9)

        self.assertTrue(locked_item["can_unlock"])
        url = "/api/count-lists/" + count_list["id"]
        part = {"part_number": "T-100"}
        other = self.auth(self.employee("other.counter"))
        self.assertEqual(self.client.post(url + "/unlock", headers=other, json=part).status_code, 403)
        unlocked = self.client.post(url + "/unlock", headers=self.auth(employee), json=part)
        self.assertEqual(unlocked.status_code, 200, unlocked.text)
        row = next(item for item in unlocked.json()["items"] if item["part_number"] == "T-100")
        self.assertFalse(row["locked"])
        self.assertTrue(row["can_lock"])
        self.assertEqual(row["actual_qty"], 10)
        self.client.post(url + "/lock", headers=self.auth(employee), json=part).raise_for_status()
        self.client.post(url + "/review", headers=self.auth(self.admin)).raise_for_status()
        self.assertEqual(self.client.post(url + "/unlock", headers=self.auth(employee), json=part).status_code, 403)
        self.client.post(url + "/unlock", headers=self.auth(self.admin), json=part).raise_for_status()

        blind = self.open_list(["T-100"], hide=True, name="Blind lock")
        blind_rack = self.client.post("/api/locations/scan", headers=self.auth(employee), json={"barcode": "BLIND-RACK", "area": "WH1_BS"}).json()
        blind_submit = self.client.post("/api/count-lists/{}/entries".format(blind["id"]), headers=self.auth(employee), json={
            "team_name": "Blind team", "member_one": "Sam", "member_two": "Riley", "idempotency_key": "blind-lock-1",
            "location_barcode": blind_rack["barcode"],
            "lines": [{"part_number": "T-100", "quantity": 10, "kind": "pallet", "pallet_key": "1"}],
        })
        self.assertEqual(blind_submit.status_code, 200, blind_submit.text)
        hidden_lock = self.client.post("/api/count-lists/{}/lock".format(blind["id"]), headers=self.auth(employee), json={"part_number": "T-100"})
        self.assertEqual(hidden_lock.status_code, 403)
        admin_lock = self.client.post("/api/count-lists/{}/lock".format(blind["id"]), headers=self.auth(self.admin), json={"part_number": "T-100"})
        self.assertEqual(admin_lock.status_code, 200, admin_lock.text)
        self.assertTrue(admin_lock.json()["items"][0]["locked"])


def load_tests(loader, standard_tests, pattern):
    suite = unittest.TestSuite()
    modes = ["sqlite"]
    if os.environ.get("INVENTORY_TEST_DATABASE_URL"):
        modes.append("postgres")
    for mode in modes:
        for name in loader.getTestCaseNames(InventoryApiTests):
            suite.addTest(InventoryApiTests(name, mode=mode))
    return suite


if __name__ == "__main__":
    unittest.main()

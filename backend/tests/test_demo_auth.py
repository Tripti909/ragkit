import unittest
from collections.abc import Iterator

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.routers.auth import router as auth_router
from app.security import issue_demo_token, require_demo_access, verify_demo_token
from app.settings import Settings, get_settings


class DemoAuthTests(unittest.TestCase):
    def setUp(self) -> None:
        self.settings = Settings(
            _env_file=None,
            demo_access_password=SecretStr("shared-team-passphrase"),
            demo_token_secret=SecretStr("a-long-random-secret-for-test-only"),
            demo_token_ttl_seconds=900,
        )
        self.app = FastAPI()
        self.app.include_router(auth_router, prefix="/api")

        @self.app.get("/api/protected", dependencies=[Depends(require_demo_access)])
        def protected_endpoint() -> dict[str, str]:
            return {"status": "authorized"}

        self.app.dependency_overrides[get_settings] = lambda: self.settings
        self.client = TestClient(self.app)

    def tearDown(self) -> None:
        self.client.close()
        self.app.dependency_overrides.clear()

    def test_api_fails_closed_when_demo_auth_is_not_configured(self) -> None:
        self.app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None)

        login = self.client.post(
            "/api/auth/token",
            json={"passphrase": "anything"},
        )
        protected = self.client.get("/api/protected")

        self.assertEqual(login.status_code, 503)
        self.assertEqual(protected.status_code, 503)

    def test_protected_route_rejects_missing_and_invalid_tokens(self) -> None:
        missing = self.client.get("/api/protected")
        invalid = self.client.get(
            "/api/protected",
            headers={"Authorization": "Bearer invalid.token"},
        )

        self.assertEqual(missing.status_code, 401)
        self.assertEqual(invalid.status_code, 401)
        self.assertEqual(
            missing.headers["www-authenticate"],
            "Bearer",
        )

    def test_login_issues_short_lived_token_for_protected_api(self) -> None:
        login = self.client.post(
            "/api/auth/token",
            json={"passphrase": "shared-team-passphrase"},
        )

        self.assertEqual(login.status_code, 200)
        login_payload = login.json()
        self.assertEqual(login_payload["tokenType"], "bearer")
        self.assertEqual(login_payload["expiresIn"], 900)

        protected = self.client.get(
            "/api/protected",
            headers={
                "Authorization": f"Bearer {login_payload['accessToken']}",
            },
        )

        self.assertEqual(protected.status_code, 200)
        self.assertEqual(protected.json(), {"status": "authorized"})

    def test_incorrect_passphrase_is_rejected(self) -> None:
        response = self.client.post(
            "/api/auth/token",
            json={"passphrase": "incorrect"},
        )

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["detail"], "The demo passphrase is incorrect.")

    def test_expired_signed_token_is_rejected(self) -> None:
        token = issue_demo_token(self.settings.demo_token_secret, -1)

        self.assertFalse(verify_demo_token(token, self.settings.demo_token_secret))

    def test_real_api_routes_advertise_bearer_authentication(self) -> None:
        from app.main import app

        schema = app.openapi()

        protected_operations = {
            "/api/documents": "get",
            "/api/chat": "post",
            "/api/pipelines": "post",
            "/api/projects": "get",
        }
        for path, method in protected_operations.items():
            operation = schema["paths"][path][method]
            self.assertTrue(operation["security"], path)
        login_operation = schema["paths"]["/api/auth/token"]["post"]
        self.assertNotIn("security", login_operation)


if __name__ == "__main__":
    unittest.main()

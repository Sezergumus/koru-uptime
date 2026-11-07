# TLS fixtures

These certificates and the private key are public, test-only credentials. Never use them for a service or add them to a machine trust store. The tests pass the certificate explicitly as an in-memory trust anchor.

`localhost.pem` is self-signed and includes SANs for localhost, 127.0.0.1, and ::1. Its long validity avoids routine clock-sensitive test failures. `expired.pem` uses the same key and identity but is already expired. No external openssl installation is required to run tests.

To regenerate with openssl (development maintenance only):

```sh
openssl req -x509 -newkey rsa:2048 -nodes -keyout test/fixtures/localhost-key.pem -out test/fixtures/localhost.pem -days 36500 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1'
openssl x509 -in test/fixtures/localhost.pem -signkey test/fixtures/localhost-key.pem -days -1 -out test/fixtures/expired.pem
```

# Dockerfile for the Volterra AI backend — builds a slim Python image and runs Uvicorn.
FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

# Shell form so ${PORT} expands at container start (Railway injects it);
# JSON-array form would pass the literal string "${PORT:-8000}" to uvicorn.
# --proxy-headers/--forwarded-allow-ips trust Railway's proxy for client IPs
# (used by the rate limiter). --no-access-log keeps logs quiet; Sentry
# captures errors instead.
CMD uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips '*' --no-access-log

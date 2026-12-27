FROM python:3.14-slim
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 DATABASE_PATH=/data/buslag.db

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app app
COPY static static

# One process only: each extra one would run its own collector.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]

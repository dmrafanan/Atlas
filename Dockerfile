FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    ATLAS_ENVIRONMENT=production ATLAS_API_HOST=0.0.0.0 \
    ATLAS_KNOWLEDGE_DB_PATH=/var/lib/atlas/chats.sqlite3 \
    ATLAS_EMPLOYEE_DATABASE_URL=sqlite:////var/lib/atlas/employees.sqlite3 \
    ATLAS_CHUNKS_PATH=/var/lib/atlas/chunks.jsonl ATLAS_PDF_UPLOAD_DIR=/var/lib/atlas/uploads \
    HF_HOME=/var/lib/atlas/models
WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
RUN pip install --no-cache-dir '.[rag,llm]' && \
    useradd --uid 10001 --create-home atlas && mkdir -p /var/lib/atlas && \
    chown atlas:atlas /var/lib/atlas
USER atlas
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"
CMD ["uvicorn", "atlas.api.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-proxy-headers"]

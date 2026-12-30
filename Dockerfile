FROM mcr.microsoft.com/dotnet/sdk:11.0-alpine AS build
WORKDIR /source

COPY src/backend/HomeManager.Api/HomeManager.Api.csproj src/backend/HomeManager.Api/
RUN dotnet restore src/backend/HomeManager.Api/HomeManager.Api.csproj

COPY src/backend/HomeManager.Api/ src/backend/HomeManager.Api/
RUN dotnet publish src/backend/HomeManager.Api/HomeManager.Api.csproj \
    --configuration Release \
    --output /app/publish \
    --no-restore \
    /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:9.0-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-spa tesseract-ocr-data-eng
ENV ASPNETCORE_URLS=http://+:8080 \
    DOTNET_EnableDiagnostics=0

COPY --from=build --chown=$APP_UID:$APP_UID /app/publish .
RUN mkdir -p /app/App_Data && chown $APP_UID:$APP_UID /app/App_Data
USER $APP_UID

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/health/ready || exit 1

ENTRYPOINT ["dotnet", "HomeManager.Api.dll"]

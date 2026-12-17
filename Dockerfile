# ---- build ----
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/FcmDemo.Api/FcmDemo.Api.csproj src/FcmDemo.Api/
RUN dotnet restore src/FcmDemo.Api/FcmDemo.Api.csproj
COPY src/ src/
RUN dotnet publish src/FcmDemo.Api/FcmDemo.Api.csproj -c Release -o /app --no-restore

# ---- run ----
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .
ENV ASPNETCORE_ENVIRONMENT=Production \
    DATA_DIR=/tmp/fcmdemo \
    PORT=8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "FcmDemo.Api.dll"]

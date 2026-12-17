using FcmDemo.Api;
using FirebaseAdmin;
using Google.Apis.Auth.OAuth2;

var builder = WebApplication.CreateBuilder(args);
// Optional, git-ignored file for local Firebase web config.
builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true);
builder.Configuration.AddEnvironmentVariables();

// Render / most PaaS hosts tell the app which port to listen on via $PORT.
var port = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrEmpty(port))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");
}

builder.Services.Configure<FirebaseWebOptions>(builder.Configuration.GetSection("FirebaseWeb"));
builder.Services.AddSingleton<TokenStore>();
builder.Services.AddSingleton<PushService>();

var app = builder.Build();

// ---- Firebase Admin SDK initialisation ---------------------------------------
// Credentials come from either:
//   FIREBASE_SERVICE_ACCOUNT_JSON  = the full JSON text of the service-account key (best for cloud hosts)
//   GOOGLE_APPLICATION_CREDENTIALS = a path to that JSON file (handy locally)
var saJson = Environment.GetEnvironmentVariable("FIREBASE_SERVICE_ACCOUNT_JSON");
var saPath = Environment.GetEnvironmentVariable("GOOGLE_APPLICATION_CREDENTIALS");
if (!string.IsNullOrWhiteSpace(saJson) || !string.IsNullOrWhiteSpace(saPath))
{
    var credential = !string.IsNullOrWhiteSpace(saJson)
        ? CredentialFactory.FromJson<ServiceAccountCredential>(saJson).ToGoogleCredential()
        : CredentialFactory.FromFile<ServiceAccountCredential>(saPath!).ToGoogleCredential();
    FirebaseApp.Create(new AppOptions { Credential = credential });
    app.Logger.LogInformation("Firebase Admin SDK initialised.");
}
else
{
    app.Logger.LogWarning("No Firebase service account configured - sending is disabled until " +
                          "FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS is set.");
}

// The service worker must be served from the site root so its scope covers the whole app,
// and must never be cached aggressively or updates won't reach the phone.
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/firebase-messaging-sw.js"))
        ctx.Response.Headers.CacheControl = "no-cache";
    await next();
});

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider
    {
        Mappings = { [".webmanifest"] = "application/manifest+json" }
    }
});

app.MapApi();

app.Run();

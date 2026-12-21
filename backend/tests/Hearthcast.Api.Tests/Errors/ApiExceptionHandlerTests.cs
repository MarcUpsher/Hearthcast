using System.Text.Json;
using Hearthcast.Api.Errors;
using Hearthcast.Data.Validation;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Hearthcast.Api.Tests.Errors;

public sealed class ApiExceptionHandlerTests
{
    [Fact]
    public async Task InvalidValueExceptionReturnsSpecificMessage()
    {
        var (status, detail) = await HandleAsync(new InvalidValueException("Custom validation detail."));

        Assert.Equal(StatusCodes.Status400BadRequest, status);
        Assert.Equal("Custom validation detail.", detail);
    }

    [Fact]
    public async Task BadHttpRequestExceptionReturnsGenericMessage()
    {
        var (status, detail) = await HandleAsync(new BadHttpRequestException("Internal parser detail.", StatusCodes.Status400BadRequest));

        Assert.Equal(StatusCodes.Status400BadRequest, status);
        Assert.Equal("The request could not be processed.", detail);
    }

    [Fact]
    public async Task UnexpectedExceptionReturnsGenericMessage()
    {
        var (status, detail) = await HandleAsync(new InvalidOperationException("Sensitive internal detail."));

        Assert.Equal(StatusCodes.Status500InternalServerError, status);
        Assert.Equal("The request could not be completed.", detail);
    }

    private static async Task<(int StatusCode, string? Detail)> HandleAsync(Exception exception)
    {
        await using var services = new ServiceCollection()
            .AddLogging()
            .AddProblemDetails()
            .BuildServiceProvider();

        var context = new DefaultHttpContext
        {
            RequestServices = services,
            Response = { Body = new MemoryStream() }
        };

        var handler = new ApiExceptionHandler(NullLogger<ApiExceptionHandler>.Instance);
        var handled = await handler.TryHandleAsync(context, exception, CancellationToken.None);
        Assert.True(handled);

        context.Response.Body.Position = 0;
        using var document = await JsonDocument.ParseAsync(context.Response.Body);
        var detail = document.RootElement.TryGetProperty("detail", out var property)
            ? property.GetString()
            : null;

        return (context.Response.StatusCode, detail);
    }
}

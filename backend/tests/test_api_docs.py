def test_product_title(api):
    assert api.get("/openapi.json").json()["info"]["title"] == "Frap-E API"
    assert "<title>Frap-E API - Swagger UI</title>" in api.get("/docs").text

const { ContextDev } = require('context.dev');

let cachedClient = null;
let cachedApiKey = null;

/**
 * Returns a lazily initialized Context.dev SDK client reading CONTEXT_DEV_API_KEY
 * from server environment variables, or null if not configured.
 */
const getContextClient = () => {
  const apiKey = process.env.CONTEXT_DEV_API_KEY ? process.env.CONTEXT_DEV_API_KEY.trim() : '';
  if (!apiKey) {
    return null;
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new ContextDev({
      apiKey,
      timeout: 15000,
      maxRetries: 1,
    });
  }

  return cachedClient;
};

/**
 * Scrapes a URL using Context.dev and extracts structured JSON matching `schema`.
 * Returns null if CONTEXT_DEV_API_KEY is missing, extraction fails, or data is empty.
 */
const scrapeStructuredJson = async ({ url, schema, instructions }) => {
  const client = getContextClient();
  if (!client) {
    return null;
  }

  try {
    const page = await client.web.scrape({
      url,
      formats: { json: true },
      jsonParams: {
        schema,
        instructions: instructions || 'Use only facts stated on the page.',
      },
    });

    if (!page?.json?.success || !page.json.data) {
      const errMsg = page?.json?.message || page?.json?.error_code || 'Empty structured JSON response';
      console.warn(`[Context.dev] Scrape returned no data for ${url}: ${errMsg}`);
      return null;
    }

    return page.json.data;
  } catch (error) {
    console.warn(`[Context.dev] Scrape failed for ${url}: ${error.message}`);
    return null;
  }
};

module.exports = { getContextClient, scrapeStructuredJson };

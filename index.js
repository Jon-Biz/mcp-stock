import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import yahooFinance from 'yahoo-finance2';
import { SMA, EMA, MACD, RSI } from 'technicalindicators';

// Suppress yahoo-finance2 debug output that interferes with MCP communication
const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info
};

// Override console methods to suppress yahoo-finance2 output
console.log = () => {};
console.warn = () => {};
console.info = () => {};
// Keep console.error but redirect to stderr to avoid interfering with MCP
console.error = (...args) => {
    process.stderr.write(args.join(' ') + '\n');
};

// Configure yahoo-finance2 to be quiet
yahooFinance.setGlobalConfig({
    validation: {
        logErrors: false,
        logOptionsErrors: false
    },
    queue: {
        concurrency: 4,
        timeout: 60000
    }
});

// Configure logging to stderr (safe for MCP stdio communication)
const logger = {
    info: (msg) => {
        const logMsg = `${new Date().toISOString()} - INFO - ${msg}`;
        process.stderr.write(logMsg + '\n');
    },
    warning: (msg) => {
        const logMsg = `${new Date().toISOString()} - WARNING - ${msg}`;
        process.stderr.write(logMsg + '\n');
    },
    error: (msg) => {
        const logMsg = `${new Date().toISOString()} - ERROR - ${msg}`;
        process.stderr.write(logMsg + '\n');
    }
};

// Custom error classes
class StockflowError extends Error {}
class ValidationError extends StockflowError {}
class APIError extends StockflowError {}

// Retry helper function
const retryOnError = (maxRetries = 3, delay = 1000) => {
    return async (fn, ...args) => {
        let lastError = null;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                return await fn(...args);
            } catch (error) {
                lastError = error;
                if (attempt < maxRetries - 1) {
                    const waitTime = delay * Math.pow(2, attempt);
                    logger.warning(`Attempt ${attempt + 1} failed, retrying in ${waitTime}ms: ${error.message}`);
                    await new Promise(resolve => setTimeout(resolve, waitTime));
                } else {
                    logger.error(`All ${maxRetries} attempts failed: ${error.message}`);
                }
            }
        }
        throw lastError;
    };
};

// Format response helper
const formatResponse = (data, error = null) => {
    const response = {
        success: error === null,
        timestamp: Math.floor(Date.now() / 1000),
        data: error === null ? data : null,
        error
    };
    
    return {
        content: [{
            type: 'text',
            text: JSON.stringify(response, null, 2)
        }]
    };
};

// Date handling helper
const formatDate = (date) => {
    if (date instanceof Date) {
        return date.toISOString().split('T')[0];
    }
    return date;
};

// Technical indicators helpers
const calculateTechnicalIndicators = (prices) => {
    try {
        const closePrices = prices.map(p => p.close);
        
        // Calculate indicators with error handling
        let sma20 = [], sma50 = [], ema12 = [], ema26 = [], macdData = [], rsiData = [];
        
        try {
            sma20 = SMA.calculate({ period: 20, values: closePrices });
            sma50 = SMA.calculate({ period: 50, values: closePrices });
            ema12 = EMA.calculate({ period: 12, values: closePrices });
            ema26 = EMA.calculate({ period: 26, values: closePrices });
        } catch (e) {
            logger.warning(`Error calculating moving averages: ${e.message}`);
        }
        
        try {
            const macdInput = { values: closePrices, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9 };
            macdData = MACD.calculate(macdInput);
        } catch (e) {
            logger.warning(`Error calculating MACD: ${e.message}`);
        }
        
        try {
            rsiData = RSI.calculate({ period: 14, values: closePrices });
        } catch (e) {
            logger.warning(`Error calculating RSI: ${e.message}`);
        }
        
        // Combine data with indicators
        const dataLength = prices.length;
        
        return prices.map((price, index) => ({
            ...price,
            date: price.date,
            SMA_20: sma20[index - (dataLength - sma20.length)] || null,
            SMA_50: sma50[index - (dataLength - sma50.length)] || null,
            EMA_12: ema12[index - (dataLength - ema12.length)] || null,
            EMA_26: ema26[index - (dataLength - ema26.length)] || null,
            MACD: macdData[index - (dataLength - macdData.length)]?.MACD || null,
            Signal_Line: macdData[index - (dataLength - macdData.length)]?.signal || null,
            RSI: rsiData[index - (dataLength - rsiData.length)] || null
        }));
    } catch (error) {
        logger.error(`Error in technical indicators calculation: ${error.message}`);
        return prices; // Return original data if indicators fail
    }
};

// Create MCP server
const server = new Server({
    name: 'stockflow-server-v2',
    version: '1.0.0'
}, {
    capabilities: {
        tools: {}
    }
});

// Tool definitions
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'get_stock_data_v2',
                description: 'Get comprehensive stock data including financials, analyst ratings, and calendar events',
                inputSchema: {
                    type: 'object',
                    properties: {
                        symbol: { type: 'string', description: 'Stock ticker symbol' },
                        include_financials: { type: 'boolean', description: 'Include quarterly financials' },
                        include_analysis: { type: 'boolean', description: 'Include analyst data' },
                        include_calendar: { type: 'boolean', description: 'Include calendar events' }
                    },
                    required: ['symbol']
                }
            },
            {
                name: 'get_historical_data_v2',
                description: 'Get historical price data with technical indicators',
                inputSchema: {
                    type: 'object',
                    properties: {
                        symbol: { type: 'string', description: 'Stock ticker symbol' },
                        period: {
                            type: 'string',
                            description: 'Time period (1d, 5d, 1mo, 3mo, 6mo, 1y, 2y, 5y, 10y, ytd, max)'
                        },
                        interval: {
                            type: 'string',
                            description: 'Data interval (1m, 2m, 5m, 15m, 30m, 60m, 90m, 1h, 1d, 5d, 1wk, 1mo, 3mo)',
                            default: '1d'
                        },
                        prepost: {
                            type: 'boolean',
                            description: 'Include pre and post market data',
                            default: false
                        }
                    },
                    required: ['symbol', 'period']
                }
            },
            {
                name: 'get_options_chain_v2',
                description: 'Get options chain data with advanced greeks and analysis',
                inputSchema: {
                    type: 'object',
                    properties: {
                        symbol: { type: 'string', description: 'Stock ticker symbol' },
                        expiration_date: { type: 'string', description: 'Options expiration date (YYYY-MM-DD)' },
                        include_greeks: { type: 'boolean', description: 'Include options greeks' }
                    },
                    required: ['symbol']
                }
            }
        ]
    };
});

// Tool handlers
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    
    try {
        let result;
        switch (name) {
            case 'get_stock_data_v2':
                result = await retryOnError(3, 1000)(getStockDataV2, args);
                break;
            case 'get_historical_data_v2':
                result = await retryOnError(3, 1000)(getHistoricalDataV2, args);
                break;
            case 'get_options_chain_v2':
                result = await retryOnError(3, 1000)(getOptionsChainV2, args);
                break;
            default:
                throw new ValidationError(`Unknown tool: ${name}`);
        }
        return result;
    } catch (error) {
        if (error instanceof ValidationError) {
            logger.error(`Validation error in ${name}: ${error.message}`);
            return formatResponse(null, `Validation error: ${error.message}`);
        } else if (error instanceof APIError) {
            logger.error(`API error in ${name}: ${error.message}`);
            return formatResponse(null, `API error: ${error.message}`);
        } else {
            logger.error(`Unexpected error in ${name}: ${error.message}`);
            return formatResponse(null, `Internal error: ${error.message}`);
        }
    }
});

// Tool implementation functions
async function getStockDataV2(args) {
    const symbol = args.symbol.trim().toUpperCase();
    const includeFinancials = args.include_financials || false;
    const includeAnalysis = args.include_analysis || false;
    const includeCalendar = args.include_calendar || false;
    
    try {
        // Get basic quote data
        const quote = await yahooFinance.quoteSummary(symbol, {
            modules: ['price', 'summaryDetail', 'defaultKeyStatistics', 'assetProfile', 'financialData', 'calendarEvents']
        });
        
        if (!quote || !quote.price) {
            throw new APIError(`No data available for ${symbol}`);
        }
        
        const price = quote.price.regularMarketPrice;
        if (!price) {
            throw new APIError(`No price data available for ${symbol}`);
        }
        
        const response = {
            basic_info: {
                symbol: symbol,
                name: quote.price.longName || quote.price.shortName || 'N/A',
                sector: quote.assetProfile?.sector || 'N/A',
                industry: quote.assetProfile?.industry || 'N/A',
                description: quote.assetProfile?.longBusinessSummary || 'N/A',
                website: quote.assetProfile?.website || 'N/A',
                employees: quote.assetProfile?.fullTimeEmployees || 0
            },
            market_data: {
                price: quote.price.regularMarketPrice,
                currency: quote.price.currency || 'USD',
                market_cap: quote.price.marketCap || quote.summaryDetail?.marketCap,
                float_shares: quote.defaultKeyStatistics?.floatShares,
                regular_market_open: quote.price.regularMarketOpen,
                regular_market_high: quote.price.regularMarketDayHigh,
                regular_market_low: quote.price.regularMarketDayLow,
                regular_market_volume: quote.price.regularMarketVolume,
                regular_market_previous_close: quote.price.regularMarketPreviousClose
            },
            valuation_metrics: {
                pe_ratio: quote.summaryDetail?.forwardPE,
                peg_ratio: quote.defaultKeyStatistics?.pegRatio,
                price_to_book: quote.defaultKeyStatistics?.priceToBook,
                enterprise_value: quote.defaultKeyStatistics?.enterpriseValue,
                enterprise_to_revenue: quote.defaultKeyStatistics?.enterpriseToRevenue,
                enterprise_to_ebitda: quote.defaultKeyStatistics?.enterpriseToEbitda
            },
            trading_info: {
                beta: quote.summaryDetail?.beta,
                '52w_high': quote.summaryDetail?.fiftyTwoWeekHigh,
                '52w_low': quote.summaryDetail?.fiftyTwoWeekLow,
                '50d_avg': quote.summaryDetail?.fiftyDayAverage,
                '200d_avg': quote.summaryDetail?.twoHundredDayAverage,
                avg_volume_10d: quote.price.averageVolume10days,
                avg_volume: quote.price.averageVolume
            }
        };
        
        if (includeFinancials) {
            try {
                const financials = await yahooFinance.quoteSummary(symbol, {
                    modules: ['incomeStatementHistoryQuarterly', 'balanceSheetHistoryQuarterly', 'cashflowStatementHistoryQuarterly']
                });
                
                response.financials = {
                    quarterly_income: financials.incomeStatementHistoryQuarterly?.incomeStatementHistory || null,
                    quarterly_balance: financials.balanceSheetHistoryQuarterly?.balanceSheetStatements || null,
                    quarterly_cashflow: financials.cashflowStatementHistoryQuarterly?.cashflowStatements || null
                };
            } catch (e) {
                logger.warning(`Could not fetch financials for ${symbol}: ${e.message}`);
            }
        }
        
        if (includeAnalysis) {
            try {
                const analysis = await yahooFinance.quoteSummary(symbol, {
                    modules: ['recommendationTrend', 'upgradeDowngradeHistory']
                });
                
                response.analysis = {
                    recommendations: analysis.recommendationTrend || null,
                    upgrade_downgrade_history: analysis.upgradeDowngradeHistory || null
                };
            } catch (e) {
                logger.warning(`Could not fetch analysis for ${symbol}: ${e.message}`);
            }
        }
        
        if (includeCalendar && quote.calendarEvents) {
            response.calendar = quote.calendarEvents;
        }
        
        return formatResponse(response);
        
    } catch (error) {
        throw new APIError(`Failed to get stock data: ${error.message}`);
    }
}

async function getHistoricalDataV2(args) {
    const symbol = args.symbol.trim().toUpperCase();
    const period = args.period;
    const interval = args.interval || '1d';
    const prepost = args.prepost || false;
    
    const validPeriods = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'ytd', 'max'];
    const validIntervals = ['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo'];
    
    if (!validPeriods.includes(period)) {
        throw new ValidationError(`Invalid period. Must be one of: ${validPeriods.join(', ')}`);
    }
    if (!validIntervals.includes(interval)) {
        throw new ValidationError(`Invalid interval. Must be one of: ${validIntervals.join(', ')}`);
    }
    
    try {
        const options = {
            period1: period,
            interval: interval,
            includeAdjustedClose: true
        };
        
        const history = await yahooFinance.historical(symbol, options);
        
        if (!history || history.length === 0) {
            throw new APIError(`No historical data available for ${symbol}`);
        }
        
        // Process data for technical indicators
        const processedData = history.map(item => ({
            date: formatDate(item.date),
            open: item.open,
            high: item.high,
            low: item.low,
            close: item.close,
            volume: item.volume,
            adjClose: item.adjClose
        }));
        
        // Calculate technical indicators
        const dataWithIndicators = calculateTechnicalIndicators(processedData);
        
        // Calculate summary statistics
        const prices = processedData.map(p => p.close);
        const priceChange = prices[prices.length - 1] - prices[0];
        const priceChangePct = (priceChange / prices[0]) * 100;
        
        // Calculate volatility (annualized)
        const returns = prices.slice(1).map((price, i) => Math.log(price / prices[i]));
        const avgReturn = returns.reduce((sum, ret) => sum + ret, 0) / returns.length;
        const variance = returns.reduce((sum, ret) => sum + Math.pow(ret - avgReturn, 2), 0) / returns.length;
        const volatility = Math.sqrt(variance * 252) * 100; // Annualized
        
        const response = {
            symbol: symbol,
            period: period,
            interval: interval,
            prepost: prepost,
            data: dataWithIndicators,
            summary: {
                start_date: dataWithIndicators[0]?.date,
                end_date: dataWithIndicators[dataWithIndicators.length - 1]?.date,
                total_days: dataWithIndicators.length,
                price_change: priceChange,
                price_change_percent: priceChangePct,
                volatility: volatility,
                highest_price: Math.max(...processedData.map(p => p.high)),
                lowest_price: Math.min(...processedData.map(p => p.low)),
                average_volume: processedData.reduce((sum, p) => sum + p.volume, 0) / processedData.length,
                current_rsi: dataWithIndicators[dataWithIndicators.length - 1]?.RSI,
                current_macd: dataWithIndicators[dataWithIndicators.length - 1]?.MACD
            }
        };
        
        return formatResponse(response);
        
    } catch (error) {
        throw new APIError(`Failed to get historical data: ${error.message}`);
    }
}

async function getOptionsChainV2(args) {
    const symbol = args.symbol.trim().toUpperCase();
    const includeGreeks = args.include_greeks || false;
    
    try {
        // Get current stock price
        const quote = await yahooFinance.quoteSummary(symbol, { modules: ['price'] });
        
        if (!quote || !quote.price) {
            throw new APIError("Could not determine current stock price");
        }
        
        const currentPrice = quote.price.regularMarketPrice;
        
        // Get options data
        const options = await yahooFinance.options(symbol, {
            date: args.expiration_date
        });
        
        if (!options) {
            throw new APIError(`No options data available for ${symbol}`);
        }
        
        // Process options chains
        const processChain = (chain, optionType) => {
            if (!chain || chain.length === 0) return { processed: [], summary: {} };
            
            const processed = chain.map(option => ({
                ...option,
                moneyness: option.strike / currentPrice,
                bid_ask_spread: option.ask - option.bid,
                bid_ask_spread_pct: ((option.ask - option.bid) / ((option.bid + option.ask) / 2)) * 100
            }));
            
            const totalVolume = processed.reduce((sum, opt) => sum + (opt.volume || 0), 0);
            const totalOpenInterest = processed.reduce((sum, opt) => sum + (opt.openInterest || 0), 0);
            const itmCount = processed.filter(opt => opt.inTheMoney).length;
            
            // Get top 3 by volume and open interest
            const sortedByVolume = [...processed].sort((a, b) => (b.volume || 0) - (a.volume || 0));
            const sortedByOI = [...processed].sort((a, b) => (b.openInterest || 0) - (a.openInterest || 0));
            
            const summary = {
                [`total_${optionType}`]: processed.length,
                [`itm_${optionType}`]: itmCount,
                total_volume: totalVolume,
                total_openInterest: totalOpenInterest,
                highest_volume_strikes: sortedByVolume.slice(0, 3).map(opt => ({
                    strike: opt.strike,
                    volume: opt.volume,
                    openInterest: opt.openInterest,
                    impliedVolatility: opt.impliedVolatility
                })),
                highest_openInterest_strikes: sortedByOI.slice(0, 3).map(opt => ({
                    strike: opt.strike,
                    volume: opt.volume,
                    openInterest: opt.openInterest,
                    impliedVolatility: opt.impliedVolatility
                }))
            };
            
            return { processed, summary };
        };
        
        const callsData = processChain(options.calls, 'calls');
        const putsData = processChain(options.puts, 'puts');
        
        // Calculate overall statistics
        const totalVolume = callsData.summary.total_volume + putsData.summary.total_volume;
        const putCallRatio = callsData.summary.total_volume > 0 ? 
            putsData.summary.total_volume / callsData.summary.total_volume : 0;
        
        // Calculate days to expiration
        let daysToExpiration = 0;
        if (args.expiration_date) {
            const expirationDate = new Date(args.expiration_date);
            const today = new Date();
            daysToExpiration = Math.floor((expirationDate - today) / (1000 * 60 * 60 * 24));
        }
        
        const response = {
            symbol: symbol,
            underlying_price: currentPrice,
            expiration_date: args.expiration_date || options.expirationDates?.[0],
            days_to_expiration: daysToExpiration,
            available_expiration_dates: options.expirationDates || [],
            summary: {
                total_volume: totalVolume,
                put_call_ratio: putCallRatio,
                total_calls: callsData.summary.total_calls,
                total_puts: putsData.summary.total_puts,
                itm_calls: callsData.summary.itm_calls,
                itm_puts: putsData.summary.itm_puts,
                calls_summary: callsData.summary,
                puts_summary: putsData.summary
            },
            calls: callsData.processed,
            puts: putsData.processed
        };
        
        return formatResponse(response);
        
    } catch (error) {
        throw new APIError(`Failed to get options data: ${error.message}`);
    }
}

// Main server function
async function main() {
    logger.info("Starting Stockflow server v2...");
    
    try {
        const transport = new StdioServerTransport();
        await server.connect(transport);
        
        logger.info("Stockflow server started and listening on stdio");
        
        // Keep the process alive
        process.on('SIGINT', () => {
            logger.info('Received SIGINT, shutting down gracefully');
            process.exit(0);
        });
        
        process.on('SIGTERM', () => {
            logger.info('Received SIGTERM, shutting down gracefully');
            process.exit(0);
        });
        
    } catch (error) {
        logger.error(`Server error: ${error.message}`);
        process.exit(1);
    }
}

// Start the server
if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch(error => {
        logger.error(`Fatal error: ${error.message}`);
        process.exit(1);
    });
}
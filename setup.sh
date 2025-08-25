#!/bin/bash

# Stockflow MCP Server Setup Script
echo "🚀 Setting up Stockflow MCP Server (JavaScript)"

# Check if Node.js is installed and version
echo "📋 Checking prerequisites..."
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed. Please install Node.js 18+ first."
    echo "   Visit: https://nodejs.org/"
    exit 1
fi

NODE_VERSION=$(node --version | cut -d 'v' -f 2)
MAJOR_VERSION=$(echo $NODE_VERSION | cut -d '.' -f 1)

if [ $MAJOR_VERSION -lt 18 ]; then
    echo "❌ Node.js version $NODE_VERSION is too old. Please upgrade to Node.js 18+"
    exit 1
fi

echo "✅ Node.js $NODE_VERSION detected"

# Check if npm is available
if ! command -v npm &> /dev/null; then
    echo "❌ npm is not available. Please install npm."
    exit 1
fi

echo "✅ npm is available"

# Create project directory structure
echo "📁 Creating project structure..."
mkdir -p stockflow-mcp-server
cd stockflow-mcp-server

# Initialize package.json if it doesn't exist
if [ ! -f "package.json" ]; then
    echo "📦 Initializing package.json..."
    cat > package.json << EOL
{
  "name": "stockflow-mcp-server",
  "version": "1.0.0",
  "description": "A Model Context Protocol server for financial data using Yahoo Finance",
  "type": "module",
  "main": "index.js",
  "bin": {
    "stockflow-server": "./index.js"
  },
  "scripts": {
    "start": "node index.js",
    "build": "echo 'No build step required for pure JavaScript'",
    "dev": "node --watch index.js",
    "test": "echo 'No tests specified' && exit 0"
  },
  "keywords": [
    "mcp",
    "model-context-protocol",
    "finance",
    "stock-data",
    "yahoo-finance",
    "technical-indicators",
    "financial-analysis"
  ],
  "author": "Your Name",
  "license": "MIT",
  "engines": {
    "node": ">=18.0.0"
  }
}
EOL
fi

# Install dependencies
echo "📦 Installing dependencies..."
npm install @modelcontextprotocol/sdk yahoo-finance2 technicalindicators

# Install dev dependencies
echo "🔧 Installing development dependencies..."
npm install --save-dev @types/node

# Create .gitignore if it doesn't exist
if [ ! -f ".gitignore" ]; then
    echo "📝 Creating .gitignore..."
    cat > .gitignore << EOL
# Dependencies
node_modules/
npm-debug.log*
yarn-debug.log*
yarn-error.log*

# Runtime data
pids
*.pid
*.seed
*.pid.lock

# Logs
logs
*.log

# Environment variables
.env
.env.local
.env.development.local
.env.test.local
.env.production.local

# IDE
.vscode/
.idea/
*.swp
*.swo

# OS
.DS_Store
Thumbs.db

# Build output
dist/
build/
EOL
fi

# Check if index.js exists
if [ ! -f "index.js" ]; then
    echo "⚠️  index.js not found. Please copy your server code to index.js"
    echo "   You can find the server code in the artifacts provided."
else
    echo "✅ index.js found"
fi

echo ""
echo "🎉 Setup complete!"
echo ""
echo "📋 Next steps:"
echo "   1. Copy your server code to index.js (if not already done)"
echo "   2. Run: npm start"
echo "   3. Configure your MCP client to use this server"
echo ""
echo "🔧 Development commands:"
echo "   npm start          - Start the server"
echo "   npm run dev        - Start with file watching"
echo ""
echo "📚 Configuration:"
echo "   Add this server to your MCP client config:"
echo "   {"
echo '     "mcpServers": {'
echo '       "stockflow": {'
echo '         "command": "node",'
echo "         \"args\": [\"$(pwd)/index.js\"]"
echo "       }"
echo "     }"
echo "   }"
echo ""
echo "✨ Happy coding!"
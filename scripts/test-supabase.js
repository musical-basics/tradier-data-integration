
import { createClient } from '@supabase/supabase-js'
import * as dotenv from 'dotenv'
import path from 'path'

// Load .env.local
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') })

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing Supabase environment variables in .env.local')
    process.exit(1)
}

console.log('Connecting to Supabase at:', supabaseUrl)
console.log('Using key starting with:', supabaseKey.substring(0, 10) + '...')

const supabase = createClient(supabaseUrl, supabaseKey)

async function testConnection() {
    try {
        const { data, error } = await supabase.from('alerts').select('count', { count: 'exact', head: true })

        if (error) {
            console.error('Connection failed:', error.message)
            console.error('Details:', error)
        } else {
            console.log('Connection successful!')
            console.log('Alerts table accessible (count query worked).')
        }
    } catch (err) {
        console.error('Unexpected error:', err)
    }
}

testConnection()

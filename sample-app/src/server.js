const axios = require('axios');
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();

app.get('/hello', async (req, res) => {

    try {

        const viewTemplate = fs.readFileSync(path.join(__dirname, 'views', 'hello.pug'), 'utf8');
        console.log(viewTemplate);
        const data = {
            welcomeMessage: 'Welcome to Pug-as-a-Service',
            hail: 'SaaS'
        }

        const pugServiceUrl = process.env.PUG_SERVICE_URL || 'http://pug-service/';
        const response = await axios.post(pugServiceUrl, { template: viewTemplate, data });

        res.send(response.data);
    
    } catch (err) {
        console.error(`error: ${err.message}`);
        res.sendStatus(500);
    }
})

const port =
    process.env.PORT === undefined || process.env.PORT === ''
        ? 3000
        : Number(process.env.PORT);
if (require.main === module) {
    const server = app.listen(port, () => {
        console.log(`Server is up and running on port: ${server.address().port}`);
    });
}

module.exports = app;

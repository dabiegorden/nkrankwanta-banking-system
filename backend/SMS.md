// SEND SMS
const axios = require('axios');
const data = {"sender": "Hello world",
"message": "Welcome to Arkesel SMS API v2. Please enjoy the experience.",
"recipients": ["233553995047","233544919953"],
// When sending SMS to Nigerian recipients, specify the use_case field
// "use_case" = "transactional"
};

const config = {
method: 'post',
url: 'https://sms.arkesel.com/api/v2/sms/send',
headers: {
'api-key': 'cE9QRUkdjsjdfjkdsj9kdiieieififiw='
},
data : data
};

axios(config)
.then(function (response) {
console.log(JSON.stringify(response.data));
})
.catch(function (error) {
console.log(error);
});

// SCHEDULE SMS
const axios = require('axios');
const data = {"sender": "Hello world",
"message": "Welcome to Arkesel SMS API v2. Please enjoy the experience.",
"recipients": ["233553995047","233544919953"],
"scheduled_date": "2021-03-17 07:00 AM",
// When sending SMS to Nigerian recipients, specify the use_case field
// "use_case" = "transactional"
};

const config = {
method: 'post',
url: 'https://sms.arkesel.com/api/v2/sms/send',
headers: {
'api-key': 'cE9QRUkdjsjdfjkdsj9kdiieieififiw=',
},
data : data
};

axios(config)
.then(function (response) {
console.log(JSON.stringify(response.data));
})
.catch(function (error) {
console.log(error);
});

// SEND SMS WITH DELIVERY WEBHOOK
const axios = require('axios');
const data = {"sender": "Hello world",
"message": "Welcome to Arkesel SMS API v2. Please enjoy the experience.",
"recipients": ["233553995047","233544919953"],
"callback_url": "https://google.com",
// When sending SMS to Nigerian recipients, specify the use_case field
// "use_case" = "transactional"
};

const config = {
method: 'post',
url: 'https://sms.arkesel.com/api/v2/sms/send',
headers: {
'api-key': 'cE9QRUkdjsjdfjkdsj9kdiieieififiw=',
},
data : data
};

axios(config)
.then(function (response) {
console.log(JSON.stringify(response.data));
})
.catch(function (error) {
console.log(error);
});

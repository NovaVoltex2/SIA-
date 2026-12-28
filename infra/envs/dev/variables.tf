variable "region" {
  type    = string
  default = "eu-west-1"
}

variable "frontend_origins" {
  type = list(string)
}

variable "mail_domain" {
  type    = string
  default = null
}

variable "mail_from" {
  type = string
}

variable "alarm_email" {
  type    = string
  default = null
}

variable "static_egress" {
  type    = bool
  default = false
}
